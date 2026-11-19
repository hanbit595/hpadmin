// 사업 페이지(자유 페이지) 읽기·저장. 관리자 전용(편집자는 _middleware 에서 403).
// GET /api/free/{lang}                 목록(국·영 각 21개: 이름·제목·주소·기본 편집 방식)
// GET /api/free/{lang}/{name}          1개. ?ref=<커밋> 이면 그 커밋 때의 본문(이전 버전 미리보기)
// GET /api/free/{lang}/{name}/history  저장 기록 최근 20개(날짜·저장한 사람)
// PUT /api/free/{lang}/{name}          {sha, body, mode?, restore?} 본문 저장. mode(visual|html)는 다음에 열 기본 방식(editor_mode)으로 기록,
//   restore(커밋 번호)가 있으면 "그 버전으로 되돌리기" 로 기록. 머리말 title·path 는 그대로
//   저장 전 정리(빌드와 같은 규칙): script·on*·javascript: 제거, iframe 은 YouTube 만. 슬라이드 위치 주석(<!--hb-script-N-->)이 빠지면 거부
import { FRAME_HEAD, FREE_NAME_RE, freeDir, groupOf, sanitizeHtml, scriptMarks, siteRelative } from '../../../shared/free';
import { isLang, sitePath, type Lang } from '../../../shared/boards';
import { ContentError, NAME, OWNER, contentBranch, getFile, graphql, listCommits, putFile } from '../../../server/content';
import { FormatError, parseMd, rebuild, type Md } from '../../../server/frontmatter';
import { fail, json, readJson, type Env } from '../../../server/http';
import { parse } from 'yaml';
import { resolvePaths } from '../../../server/resolve';
import { audit, getSession, type SessionUser } from '../../../server/session';
import { setPostRefs } from '../../../server/uploads';
import { checkUploadsExist } from '../posts/[[path]]';

type Entries = {
  repository: { folder: { entries: { name: string; object: { text: string | null } | null }[] } | null; menu: { text: string | null } | null };
};

/** menu.yml 에서 주소(link) → 메뉴 이름(소메뉴 우선, 없으면 대메뉴)과 묶음(대메뉴 이름) */
function menuNames(text: string | null | undefined): Map<string, { label: string; group: string; order: number }> {
  const out = new Map<string, { label: string; group: string; order: number }>();
  const norm = (l: unknown) => String(l ?? '').trim().replace(/^https?:\/\/(www\.)?hanbitinnotech\.com/i, '').split(/[?#]/)[0];
  try {
    const data = (parse(text ?? '') ?? {}) as { menu?: { label?: unknown; link?: unknown; items?: { label?: unknown; link?: unknown }[] }[] };
    for (const m of data.menu ?? []) {
      const group = String(m.label ?? '').trim();
      for (const it of m.items ?? [])
        if (it.link && it.label && !out.has(norm(it.link))) out.set(norm(it.link), { label: String(it.label).trim(), group, order: out.size });
      if (m.link && m.label && !out.has(norm(m.link))) out.set(norm(m.link), { label: group, group, order: out.size });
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
      folder:object(expression:$e){... on Tree{entries{name object{... on Blob{text}}}}}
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
        return { name, title: hit?.label ?? name, path, mode: isVisual(md.fm) ? 'visual' : 'html', group: hit?.group || groupOf(name), order: hit?.order ?? 9999 };
      } catch {
        return { name, title: name, path: '', mode: 'html', group: groupOf(name), order: 9999, broken: true };
      }
    });
  items.sort((x, y) => x.order - y.order || x.name.localeCompare(y.name));
  return json({ ok: true, items, branch });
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
  const [{ path, file, md }, rn] = await Promise.all([read(env, lang, name), getFile(env, 'content/renames.json').catch(() => null)]);
  let renames: Record<string, string> = {};
  try {
    renames = rn ? (JSON.parse(rn.text) as Record<string, string>) : {};
  } catch {
    renames = {};
  }
  const imgs = [...md.body.matchAll(/<img\b[^>]*?\ssrc\s*=\s*"([^"]*)"/gi)].map((m) => sitePath(m[1].trim())).filter((p): p is string => !!p);
  const resolved = await resolvePaths(env, imgs, renames, 'view').catch(() => ({}) as Record<string, string>);
  return json({ ok: true, path, sha: file.sha, fm: md.fm, body: md.body, branch: contentBranch(env), resolved, frameHead: FRAME_HEAD.includes(name) });
}

async function onPut(env: Env, request: Request, user: SessionUser, lang: Lang, name: string) {
  const input = await readJson(request);
  const sha = typeof input?.sha === 'string' ? input.sha : '';
  if (!sha || typeof input?.body !== 'string') return fail(400, '입력 값이 올바르지 않습니다. 페이지를 다시 열어 주세요.');
  const mode = input.mode === 'visual' || input.mode === 'html' ? input.mode : null;
  const restore = typeof input.restore === 'string' && REF_RE.test(input.restore) ? input.restore : null;
  const { path, file, md } = await read(env, lang, name);
  if (file.sha !== sha) return fail(409, '다른 사람이 먼저 이 페이지를 고쳤습니다. 내 변경 내용을 따로 복사해 두고, 페이지를 다시 연 뒤 저장해 주세요.');

  const trim = (s: string) => s.replace(/^[\r\n]+|[\r\n]+$/g, '');
  if (trim(input.body) === md.body) return json({ ok: true, unchanged: true, sha: file.sha, path, branch: contentBranch(env) });
  const clean = sanitizeHtml(siteRelative(trim(input.body)));
  if (clean.html === md.body) return json({ ok: true, unchanged: true, sha: file.sha, path, branch: contentBranch(env), removed: clean.removed });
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
  });
  await setPostRefs(env, path, text);
  return json({ ok: true, sha: res.sha, commit: res.commit, path, branch: contentBranch(env), removed: clean.removed, body: clean.html });
}

export const onRequest: PagesFunction<Env> = async ({ request, env, params }) => {
  const user = await getSession(env, request);
  if (!user) return fail(401, '로그인이 필요합니다.');
  const parts = Array.isArray(params.path) ? params.path : params.path ? [params.path] : [];
  const [lang, name, sub, ...rest] = parts;
  if (!isLang(lang) || rest.length || (sub !== undefined && sub !== 'history') || (name !== undefined && !FREE_NAME_RE.test(name)))
    return fail(404, '화면 주소가 올바르지 않습니다.');
  try {
    if (!name && request.method === 'GET') return await list(env, lang);
    if (name && sub === 'history' && request.method === 'GET') return await onHistory(env, lang, name);
    if (sub) return fail(405, '지원하지 않는 요청입니다.');
    if (name && request.method === 'GET') return await onGet(env, lang, name, new URL(request.url).searchParams.get('ref'));
    if (name && request.method === 'PUT') return await onPut(env, request, user, lang, name);
    return fail(405, '지원하지 않는 요청입니다.');
  } catch (e) {
    if (e instanceof ContentError) return fail(e.status, e.message);
    throw e;
  }
};
