// 사업 페이지(자유 페이지) 읽기·저장. 관리자 전용(편집자는 _middleware 에서 403).
// GET /api/free/{lang}                 목록(국·영 각 21개: 이름·제목·주소·기본 편집 방식)
// GET /api/free/{lang}/{name}          1개. ?ref=<커밋> 이면 그 커밋 때의 본문(이전 버전 미리보기)
// GET /api/free/{lang}/{name}/history  저장 기록 최근 20개(날짜·저장한 사람)
// PUT /api/free/{lang}/{name}          {sha, body, mode?, restore?} 본문 저장. mode(visual|html)는 다음에 열 기본 방식(editor_mode)으로 기록,
//   restore(커밋 번호)가 있으면 "그 버전으로 되돌리기" 로 기록. 머리말 title·path 는 그대로
//   저장 전 정리(빌드와 같은 규칙): script·on*·javascript: 제거, iframe 은 YouTube 만. 슬라이드 위치 주석(<!--hb-script-N-->)이 빠지면 거부
import { FRAME_HEAD, FREE_NAME_RE, freeDir, groupOf, sanitizeHtml, scriptMarks, siteRelative } from '../../../shared/free';
import { isLang, sitePath, type Lang } from '../../../shared/boards';
import { ContentError, NAME, OWNER, commitFiles, contentBranch, getFile, graphql, headCommit, listCommits, putFile } from '../../../server/content';
import { FormatError, editFrontMatter, newMd, parseMd, rebuild, type Md } from '../../../server/frontmatter';
import { fail, json, readJson, type Env } from '../../../server/http';
import { parse } from 'yaml';
import { YamlPatchError, patchYaml, readYaml } from '../../../server/yamlpatch';
import { resolvePaths } from '../../../server/resolve';
import { audit, getSession, type SessionUser } from '../../../server/session';
import { setPostRefs } from '../../../server/uploads';
import { checkUploadsExist } from '../posts/[[path]]';

type Entries = {
  repository: { folder: { entries: { name: string; oid: string; object: { text: string | null } | null }[] } | null; menu: { text: string | null } | null };
};

type MenuItem = { label?: unknown; link?: unknown; new_window?: unknown; visible?: unknown; class?: unknown };
type MenuData = { menu?: { label?: unknown; link?: unknown; items?: MenuItem[] }[] };

const norm = (l: unknown) => String(l ?? '').trim().replace(/^https?:\/\/(www\.)?hanbitinnotech\.com/i, '').split(/[?#]/)[0];
const menuPath = (lang: Lang) => `cms/${lang === 'en' ? 'en/' : ''}settings/menu.yml`;
const pagePath = (lang: Lang, slug: string) => `${lang === 'en' ? '/en' : ''}/page/${slug}.html`;
const langLabel = (lang: Lang) => (lang === 'en' ? '영문' : '국문');

/** menu.yml 에서 주소(link) → 메뉴 이름(소메뉴 우선, 없으면 대메뉴)과 묶음(대메뉴 이름), 소메뉴 공개 여부(없으면 null) */
function menuNames(text: string | null | undefined): Map<string, { label: string; group: string; order: number; visible: boolean | null }> {
  const out = new Map<string, { label: string; group: string; order: number; visible: boolean | null }>();
  try {
    const data = (parse(text ?? '') ?? {}) as MenuData;
    for (const m of data.menu ?? []) {
      const group = String(m.label ?? '').trim();
      for (const it of m.items ?? [])
        if (it.link && it.label && !out.has(norm(it.link)))
          out.set(norm(it.link), { label: String(it.label).trim(), group, order: out.size, visible: it.visible !== false });
      if (m.link && m.label && !out.has(norm(m.link))) out.set(norm(m.link), { label: group, group, order: out.size, visible: null });
    }
  } catch {
    // 메뉴 파일을 못 읽으면 파일 이름으로 표시
  }
  return out;
}

const isVisual = (fm: Record<string, unknown>) => String(fm.editor_mode ?? '').toLowerCase() === 'visual';

/** 머리말 editor_mode 줄의 값만 바꾼다(원래 따옴표 방식 유지). 줄이 없으면 끝에 붙인다 */
function setEditorMode(fmText: string, mode: 'visual' | 'html'): string {
  const re = /^(editor_mode[ \t]*:[ \t]*)(["']?)[A-Za-z]*\2([ \t]*(?:#.*)?\r?)$/m;
  if (re.test(fmText)) return fmText.replace(re, (_m, a: string, q: string, rest: string) => `${a}${q}${mode}${q}${rest}`);
  return `${fmText}${fmText.length ? '\n' : ''}editor_mode: "${mode}"`;
}

/** 저장할 파일 글자: 본문 교체 + editor_mode(다음에 열 기본 방식 = 이번 저장 방식). 파일 끝 줄바꿈은 원래대로 */
export function freeFileText(md: Md, original: string, html: string, mode: 'visual' | 'html' | null): string {
  const fmText = mode && (isVisual(md.fm) ? 'visual' : 'html') !== mode ? setEditorMode(md.fmText, mode) : md.fmText;
  const ending = /(?:\r?\n)*$/.exec(original)?.[0] ?? '';
  return rebuild(md, fmText, html).replace(/(?:\r?\n)+$/, '') + ending;
}

async function list(env: Env, lang: Lang) {
  const branch = contentBranch(env);
  const dir = freeDir(lang);
  const q = await graphql<Entries>(
    env,
    `query($o:String!,$n:String!,$e:String!,$m:String!){repository(owner:$o,name:$n){
      folder:object(expression:$e){... on Tree{entries{name oid object{... on Blob{text}}}}}
      menu:object(expression:$m){... on Blob{text}}}}`,
    { o: OWNER, n: NAME, e: `${branch}:${dir}`, m: `${branch}:cms/${lang === 'en' ? 'en/' : ''}settings/menu.yml` },
  );
  const names = menuNames(q.repository.menu?.text);
  const folder = q.repository.folder;
  if (!folder) throw new ContentError(404, `저장소(${branch})에 ${dir}/ 폴더가 없습니다. 홈페이지 쪽 작업이 먼저 반영되어야 합니다.`);
  const items = folder.entries
    .filter((e) => e.name.endsWith('.md'))
    .map((e) => {
      const name = e.name.slice(0, -3);
      try {
        const md = parseMd(e.object?.text ?? '', `${dir}/${e.name}`);
        const path = String(md.fm.path ?? '').trim();
        const hit = names.get(path);
        return {
          name,
          title: hit?.label ?? name,
          path,
          mode: isVisual(md.fm) ? 'visual' : 'html',
          group: hit?.group || groupOf(name),
          order: hit?.order ?? 9999,
          visible: hit?.visible ?? null,
          created: md.fm.created === true,
          sha: e.oid,
        };
      } catch {
        return { name, title: name, path: '', mode: 'html', group: groupOf(name), order: 9999, visible: null, created: false, sha: e.oid, broken: true };
      }
    });
  items.sort((x, y) => x.order - y.order || x.name.localeCompare(y.name));
  // 새 페이지 만들기: 대메뉴·소메뉴 이름(위치 고르기용)
  let menu: { label: string; items: string[] }[] = [];
  try {
    const data = (parse(q.repository.menu?.text ?? '') ?? {}) as MenuData;
    menu = (data.menu ?? []).map((m) => ({ label: String(m.label ?? ''), items: (m.items ?? []).map((i) => String(i.label ?? '')) }));
  } catch {
    menu = [];
  }
  return json({ ok: true, items, branch, menu });
}

async function read(env: Env, lang: Lang, name: string, ref?: string) {
  const path = `${freeDir(lang)}/${name}.md`;
  const file = await getFile(env, path, ref);
  if (!file) throw new ContentError(404, ref ? '그 버전에는 이 페이지 파일이 없습니다.' : '페이지 파일을 찾지 못했습니다.');
  try {
    return { path, file, md: parseMd(file.text, path) };
  } catch (e) {
    if (e instanceof FormatError) throw new ContentError(422, `페이지 파일 형식을 읽지 못했습니다. ${e.message}`);
    throw e;
  }
}

const REF_RE = /^[0-9a-f]{7,40}$/;

async function onHistory(env: Env, lang: Lang, name: string) {
  const items = await listCommits(env, `${freeDir(lang)}/${name}.md`, 20);
  return json({ ok: true, items });
}

async function onGet(env: Env, lang: Lang, name: string, ref: string | null) {
  if (ref !== null) {
    if (!REF_RE.test(ref)) return fail(400, '버전 번호가 올바르지 않습니다.');
    const { md } = await read(env, lang, name, ref);
    return json({ ok: true, ref, body: md.body, mode: isVisual(md.fm) ? 'visual' : 'html' });
  }
  const [{ path, file, md }, rn, mf] = await Promise.all([
    read(env, lang, name),
    getFile(env, 'content/renames.json').catch(() => null),
    getFile(env, menuPath(lang)).catch(() => null),
  ]);
  // 홈페이지 메뉴 공개 여부(메뉴 항목이 없으면 null) — 편집 화면의 공개/숨김 단추
  const visible = menuNames(mf?.text).get(norm(md.fm.path))?.visible ?? null;
  let renames: Record<string, string> = {};
  try {
    renames = rn ? (JSON.parse(rn.text) as Record<string, string>) : {};
  } catch {
    renames = {};
  }
  const imgs = [...md.body.matchAll(/<img\b[^>]*?\ssrc\s*=\s*"([^"]*)"/gi)].map((m) => sitePath(m[1].trim())).filter((p): p is string => !!p);
  const resolved = await resolvePaths(env, imgs, renames, 'view').catch(() => ({}) as Record<string, string>);
  return json({ ok: true, path, sha: file.sha, fm: md.fm, body: md.body, branch: contentBranch(env), resolved, frameHead: FRAME_HEAD.includes(name), visible });
}

async function onPut(env: Env, request: Request, user: SessionUser, lang: Lang, name: string) {
  const input = await readJson(request);
  const sha = typeof input?.sha === 'string' ? input.sha : '';
  if (!sha || typeof input?.body !== 'string') return fail(400, '입력 값이 올바르지 않습니다. 페이지를 다시 열어 주세요.');
  const mode = input.mode === 'visual' || input.mode === 'html' ? input.mode : null;
  const restore = typeof input.restore === 'string' && REF_RE.test(input.restore) ? input.restore : null;
  const got = await read(env, lang, name);
  const { path, file } = got;
  let md = got.md;
  if (file.sha !== sha) return fail(409, '다른 사람이 먼저 이 페이지를 고쳤습니다. 내 변경 내용을 따로 복사해 두고, 페이지를 다시 연 뒤 저장해 주세요.');

  // 새로 만든 페이지(created)만: 상단 제목·소개·이미지(머리말 hero_*) 수정
  let heroChanged: string[] = [];
  if (input.hero !== undefined) {
    if (md.fm.created !== true) return fail(400, '상단 제목·소개는 새로 만든 페이지에서만 고칠 수 있습니다.');
    const h = (input.hero && typeof input.hero === 'object' ? input.hero : {}) as Record<string, unknown>;
    const heroTitle = str(h.hero_title);
    const heroDesc = str(h.hero_desc, 500);
    const heroImage = str(h.hero_image, 300);
    if (!heroTitle || !heroDesc) return fail(400, '상단 제목·소개를 비울 수 없습니다.');
    if (heroImage && !/^\/uploads\/[\w./-]+$/.test(heroImage)) return fail(400, '상단 이미지 주소가 올바르지 않습니다. 이미지를 다시 넣어 주세요.');
    const r = editFrontMatter(md.fmText, md.fm, { hero_title: heroTitle, hero_desc: heroDesc, hero_image: heroImage });
    heroChanged = r.changed;
    md = { ...md, fmText: r.fmText };
  }

  const trim = (s: string) => s.replace(/^[\r\n]+|[\r\n]+$/g, '');
  if (!heroChanged.length && trim(input.body) === md.body) return json({ ok: true, unchanged: true, sha: file.sha, path, branch: contentBranch(env) });
  const clean = sanitizeHtml(siteRelative(trim(input.body)));
  if (!heroChanged.length && clean.html === md.body)
    return json({ ok: true, unchanged: true, sha: file.sha, path, branch: contentBranch(env), removed: clean.removed });
  const lost = scriptMarks(md.body).filter((m) => !scriptMarks(clean.html).includes(m));
  if (lost.length) return fail(400, `슬라이드 위치 표시 주석이 지워졌습니다: ${lost.join(' ')}. 지우지 말고 원래 자리에 두어 주세요(저장하지 않았습니다).`);

  const text = freeFileText(md, file.text, clean.html, mode);
  await checkUploadsExist(env, text, md.fmText + md.body);
  const title = String(md.fm.title ?? name);
  const label = `${title}(${lang === 'en' ? '영문' : '국문'})`;
  const msg = restore
    ? `[관리자] 사업 페이지 되돌리기: ${label} ${restore.slice(0, 7)} 버전으로 (${user.displayName})`
    : `[관리자] 사업 페이지 저장: ${label} (${user.displayName})`;
  const res = await putFile(env, path, text, msg, file.sha);
  await audit(env, user.id, restore ? 'free_restore' : 'free_save', path, {
    label,
    removed: clean.removed,
    commit: res.commit.slice(0, 7),
    ...(restore ? { from: restore.slice(0, 7) } : {}),
    ...(mode ? { mode } : {}),
    ...(heroChanged.length ? { hero: heroChanged } : {}),
  });
  await setPostRefs(env, path, text);
  return json({ ok: true, sha: res.sha, commit: res.commit, path, branch: contentBranch(env), removed: clean.removed, body: clean.html });
}

// ───── 새 페이지 만들기·공개/숨김·삭제(2026-11-19). 페이지 파일과 menu.yml 을 한 커밋으로 ─────

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

async function readMenu(env: Env, lang: Lang, ref: string): Promise<{ path: string; text: string; data: MenuData }> {
  const path = menuPath(lang);
  const f = await getFile(env, path, ref);
  if (!f) throw new ContentError(404, `${path} 파일이 없습니다.`);
  return { path, text: f.text, data: (readYaml(f.text) ?? {}) as MenuData };
}

/** 쓸 수 없는 이름: 기존 사업 페이지(국·영), 홈페이지 고정 페이지, 저장소 최상위·content/pages 폴더 이름 */
async function takenNames(env: Env, ref: string): Promise<Set<string>> {
  type T = { entries: { name: string }[] } | null;
  const dirs = {
    a: '',
    b: 'cms/free',
    c: 'cms/en/free',
    d: 'content/pages/ko/page',
    e: 'content/pages/en/page',
    f: 'content/pages/ko',
    g: 'content/pages/en',
    h: 'static',
    i: 'static/page',
  };
  const fields = Object.entries(dirs)
    .map(([k, d]) => `${k}:object(expression:"${ref}:${d}"){... on Tree{entries{name}}}`)
    .join('\n');
  const q = await graphql<{ repository: Record<string, T> }>(env, `query($o:String!,$n:String!){repository(owner:$o,name:$n){${fields}}}`, { o: OWNER, n: NAME });
  // 빌드가 만드는 홈페이지 폴더·파일 이름(저장소에는 없음)
  const out = new Set<string>(['board', 'page', 'en', 'ko', 'uploads', 'index', 'sitemap', 'robots', 'search', 'api', 'admin', '404']);
  for (const t of Object.values(q.repository)) for (const e of t?.entries ?? []) out.add(e.name.replace(/\.(md|html?)$/i, '').toLowerCase());
  return out;
}

async function onCreate(env: Env, request: Request, user: SessionUser) {
  const input = await readJson(request);
  const slug = str(input?.slug, 41);
  if (!FREE_NAME_RE.test(slug)) return fail(400, '주소 이름(slug)은 영문 소문자·숫자·_ 만 1~40자로 써 주세요.');
  const pages = (Array.isArray(input?.pages) ? input.pages : []) as Record<string, unknown>[];
  const langs = pages.map((p) => p?.lang);
  if (!pages.length || pages.length > 2 || !langs.every(isLang) || new Set(langs).size !== langs.length)
    return fail(400, '언어 선택이 올바르지 않습니다.');
  const heroImage = str(input?.hero_image, 300);
  if (heroImage && !/^\/uploads\/[\w./-]+$/.test(heroImage)) return fail(400, '상단 이미지 주소가 올바르지 않습니다. 이미지를 다시 넣어 주세요.');

  const parent = await headCommit(env);
  if ((await takenNames(env, parent)).has(slug)) return fail(400, `"${slug}" 는 이미 있는 페이지·폴더 이름입니다. 다른 이름을 써 주세요.`);
  const files: { path: string; text: string }[] = [];
  const labels: string[] = [];
  for (const p of pages) {
    const lang = p.lang as Lang;
    const label = str(p.label, 60);
    const heroTitle = str(p.hero_title);
    const heroDesc = str(p.hero_desc, 500);
    if (!label || !heroTitle || !heroDesc) return fail(400, `${langLabel(lang)}: 메뉴 이름·상단 제목·상단 소개를 모두 써 주세요.`);
    const menu = await readMenu(env, lang, parent);
    const group = menu.data.menu?.[Number(p.group)];
    if (!group || !Number.isInteger(Number(p.group))) return fail(400, `${langLabel(lang)}: 대메뉴를 다시 골라 주세요.`);
    const items = group.items ?? (group.items = []);
    const after = Number(p.after); // -1 = 맨 앞
    if (!Number.isInteger(after) || after < -1 || after >= items.length) return fail(400, `${langLabel(lang)}: 메뉴 위치를 다시 골라 주세요.`);
    const path = pagePath(lang, slug);
    if ((menu.data.menu ?? []).some((m) => norm(m.link) === path || (m.items ?? []).some((i) => norm(i.link) === path)))
      return fail(400, `${langLabel(lang)} 메뉴에 이미 ${path} 항목이 있습니다.`);
    const nums = items.map((i) => Number(/sub_menu_(\d+)/.exec(String(i.class ?? ''))?.[1] ?? 0));
    const cls = `sub_menu_${String(Math.max(0, ...nums) + 1).padStart(2, '0')}`;
    items.splice(after + 1, 0, { label, link: path, new_window: false, visible: false, class: cls });
    const text = newMd(
      [
        ['title', label],
        ['path', path],
        ['editor_mode', 'visual'],
        ['created', true],
        ['hero_title', heroTitle],
        ['hero_desc', heroDesc],
        ['hero_image', heroImage || undefined],
      ],
      '',
    );
    files.push({ path: `${freeDir(lang)}/${slug}.md`, text }, { path: menu.path, text: patchYaml(menu.text, menu.data).text });
    labels.push(`${label}(${langLabel(lang)})`);
  }
  if (heroImage) await checkUploadsExist(env, heroImage, '');
  const commit = await commitFiles(env, parent, files, `[관리자] 사업 페이지 만들기: ${labels.join(', ')} /page/${slug}.html 숨김 (${user.displayName})`);
  for (const f of files.filter((x) => x.path.endsWith('.md'))) {
    await audit(env, user.id, 'free_create', f.path, { labels, commit: commit.slice(0, 7) });
    await setPostRefs(env, f.path, f.text);
  }
  return json({ ok: true, commit, slug, branch: contentBranch(env) });
}

async function onVisible(env: Env, request: Request, user: SessionUser, lang: Lang, name: string) {
  const input = await readJson(request);
  if (typeof input?.visible !== 'boolean') return fail(400, '입력 값이 올바르지 않습니다.');
  const visible = input.visible;
  const parent = await headCommit(env);
  const { md } = await read(env, lang, name, parent);
  const path = norm(md.fm.path);
  const menu = await readMenu(env, lang, parent);
  let hit = 0;
  for (const m of menu.data.menu ?? [])
    for (const it of m.items ?? [])
      if (norm(it.link) === path) {
        it.visible = visible;
        hit++;
      }
  if (!hit) return fail(400, '홈페이지 메뉴에 이 페이지 항목이 없어 공개/숨김을 바꿀 수 없습니다.');
  const patched = patchYaml(menu.text, menu.data);
  if (!patched.changed) return json({ ok: true, unchanged: true, visible });
  const label = `${String(md.fm.title ?? name)}(${langLabel(lang)})`;
  const commit = await commitFiles(env, parent, [{ path: menu.path, text: patched.text }], `[관리자] 사업 페이지 ${visible ? '공개' : '숨김'}: ${label} (${user.displayName})`);
  await audit(env, user.id, 'free_visible', `${freeDir(lang)}/${name}.md`, { label, visible, commit: commit.slice(0, 7) });
  return json({ ok: true, visible, commit });
}

async function onDelete(env: Env, request: Request, user: SessionUser, lang: Lang, name: string) {
  const input = await readJson(request);
  const parent = await headCommit(env);
  const { path, file, md } = await read(env, lang, name, parent);
  if (md.fm.created !== true) return fail(403, '기존 사업 페이지는 삭제할 수 없습니다. 숨김만 할 수 있습니다.');
  if (input?.sha !== file.sha) return fail(409, '다른 사람이 먼저 이 페이지를 고쳤습니다. 목록을 다시 연 뒤 삭제해 주세요.');
  const site = norm(md.fm.path);
  const menu = await readMenu(env, lang, parent);
  for (const m of menu.data.menu ?? []) if (m.items) m.items = m.items.filter((i) => norm(i.link) !== site);
  const patched = patchYaml(menu.text, menu.data);
  const files: { path: string; text: string | null }[] = [{ path, text: null }];
  if (patched.changed) files.push({ path: menu.path, text: patched.text });
  const label = `${String(md.fm.title ?? name)}(${langLabel(lang)})`;
  const commit = await commitFiles(env, parent, files, `[관리자] 사업 페이지 삭제: ${label} ${site} (${user.displayName})`);
  await audit(env, user.id, 'free_delete', path, { label, commit: commit.slice(0, 7) });
  await setPostRefs(env, path, '');
  return json({ ok: true, commit });
}

export const onRequest: PagesFunction<Env> = async ({ request, env, params }) => {
  const user = await getSession(env, request);
  if (!user) return fail(401, '로그인이 필요합니다.');
  const parts = Array.isArray(params.path) ? params.path : params.path ? [params.path] : [];
  const [lang, name, sub, ...rest] = parts;
  try {
    if (lang === 'new' && !name && request.method === 'POST') return await onCreate(env, request, user);
    if (!isLang(lang) || rest.length || (sub !== undefined && sub !== 'history' && sub !== 'visible') || (name !== undefined && !FREE_NAME_RE.test(name)))
      return fail(404, '화면 주소가 올바르지 않습니다.');
    if (!name && request.method === 'GET') return await list(env, lang);
    if (name && sub === 'history' && request.method === 'GET') return await onHistory(env, lang, name);
    if (name && sub === 'visible' && request.method === 'PUT') return await onVisible(env, request, user, lang, name);
    if (sub) return fail(405, '지원하지 않는 요청입니다.');
    if (name && request.method === 'GET') return await onGet(env, lang, name, new URL(request.url).searchParams.get('ref'));
    if (name && request.method === 'PUT') return await onPut(env, request, user, lang, name);
    if (name && request.method === 'DELETE') return await onDelete(env, request, user, lang, name);
    return fail(405, '지원하지 않는 요청입니다.');
  } catch (e) {
    if (e instanceof ContentError) return fail(e.status, e.message);
    if (e instanceof YamlPatchError) return fail(422, `메뉴 파일(menu.yml)을 고치지 못했습니다. ${e.message}`);
    throw e;
  }
};
