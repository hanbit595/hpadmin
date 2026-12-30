// /api/sim/{lang}[/{slug}[/viewer]] : 시뮬레이션 사례(홍보센터 > 시뮬레이션). 관리자 전용(_middleware 편집자 허용 목록 밖).
// 사례 = cms/(en/)simulation/<slug>.md (머리말 + 설명 HTML), 3D 파일 = uploads/sim/<slug>.html(브라우저에서 변환한 보기 전용본만 받음)
import { CATEGORIES, isLang, type Lang } from '../../../shared/boards';
import { SIM_MAX, SIM_RESERVED, SIM_SLUG_RE, checkSim, simDir, simPath, viewerFile, youtubeId } from '../../../shared/sim';
import { MAX_PARTS, PART_BYTES, cleanTitle, loaderHtml, partPath, partsDir } from '../../../shared/simloader';
import { ContentError, NAME, OWNER, commitFiles, contentBranch, createBlob, deleteFile, fileSha, getFile, graphql, headCommit, listDir, putFile } from '../../../server/content';
import { FormatError, editFrontMatter, newMd, parseMd, rebuild } from '../../../server/frontmatter';
import { fail, json, readJson, type Env } from '../../../server/http';
import { audit, getSession, type SessionUser } from '../../../server/session';
import { removePostUploads, setPostRefs } from '../../../server/uploads';
import { checkUploadsExist } from '../posts/[[path]]';

const LANG_KO = { ko: '국문', en: '영문' } as const;
const msg = (kind: string, lang: Lang, title: string, user: SessionUser) => `[관리자] 시뮬레이션(${LANG_KO[lang]}) ${kind}: ${title} (${user.displayName})`;

/** 화면에서 온 칸 정리(모르는 칸은 버림). 빈 선택 칸은 '' */
function cleanFields(input: unknown): Record<string, unknown> {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of ['title', 'youtube', 'thumbnail', 'viewer', 'related', 'date'])
    if (k in o) out[k] = typeof o[k] === 'string' ? (o[k] as string).trim() : '';
  if ('categories' in o) out.categories = Array.isArray(o.categories) ? o.categories.filter((c) => (CATEGORIES as readonly unknown[]).includes(c)) : [];
  for (const k of ['kwp', 'modules', 'arrays', 'parking', 'order'])
    if (k in o) out[k] = typeof o[k] === 'number' && Number.isFinite(o[k]) ? o[k] : k === 'order' ? 0 : '';
  if ('visible' in o) out.visible = o.visible !== false;
  return out;
}

interface Row {
  slug: string;
  sha: string;
  title: string;
  categories: string[];
  thumbnail: string;
  vid: string;
  visible: boolean;
  order: number;
  date: string;
  viewer: string;
  kwp: string;
  error?: string;
}

async function list(env: Env, lang: Lang) {
  const branch = contentBranch(env);
  const q = await graphql<{ repository: { folder: { entries: { name: string; type: string; oid: string; object: { text: string | null } | null }[] } | null } }>(
    env,
    `query($o:String!,$n:String!,$e:String!){repository(owner:$o,name:$n){
      folder:object(expression:$e){... on Tree{entries{name type oid object{... on Blob{text}}}}}}}`,
    { o: OWNER, n: NAME, e: `${branch}:${simDir(lang)}` },
  );
  const rows: Row[] = [];
  for (const e of q.repository.folder?.entries ?? []) {
    if (e.type !== 'blob' || !e.name.endsWith('.md')) continue;
    const slug = e.name.slice(0, -3);
    try {
      const fm = parseMd(e.object?.text ?? '', `${simDir(lang)}/${e.name}`).fm;
      const s = (k: string) => (typeof fm[k] === 'string' || typeof fm[k] === 'number' ? String(fm[k]) : '');
      rows.push({
        slug,
        sha: e.oid,
        title: s('title') || slug,
        categories: Array.isArray(fm.categories) ? fm.categories.map(String) : fm.categories ? [String(fm.categories)] : [],
        thumbnail: s('thumbnail'),
        vid: youtubeId(s('youtube')) ?? '',
        visible: fm.visible !== false,
        order: typeof fm.order === 'number' ? fm.order : 0,
        date: s('date').slice(0, 10),
        viewer: s('viewer'),
        kwp: s('kwp'),
        error: checkSim(fm, slug) ?? undefined,
      });
    } catch (err) {
      rows.push({ slug, sha: e.oid, title: slug, categories: [], thumbnail: '', vid: '', visible: false, order: 0, date: '', viewer: '', kwp: '', error: err instanceof Error ? err.message : '읽지 못함' });
    }
  }
  rows.sort((a, b) => a.order - b.order || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return json({ ok: true, branch, items: rows });
}

async function read(env: Env, lang: Lang, slug: string) {
  const path = simPath(lang, slug);
  const file = await getFile(env, path);
  if (!file) throw new ContentError(404, '사례를 찾지 못했습니다. 이미 삭제되었을 수 있습니다.');
  try {
    return { path, file, md: parseMd(file.text, path) };
  } catch (e) {
    if (e instanceof FormatError) throw new ContentError(422, `사례 파일 형식을 읽지 못했습니다. ${e.message}`);
    throw e;
  }
}

/** 저장 전 검사: 칸 규칙 + 3D 파일·썸네일이 저장소에 있는지 */
async function checkAll(env: Env, fm: Record<string, unknown>, slug: string, text: string, before: string) {
  const err = checkSim(fm, slug);
  if (err) throw new ContentError(400, err);
  const viewer = String(fm.viewer ?? '').trim();
  if (viewer && !(await fileSha(env, viewer.slice(1)))) throw new ContentError(400, '3D 파일이 저장소에 없습니다. 3D 파일을 다시 올려 주세요.');
  await checkUploadsExist(env, text, before);
}

async function create(env: Env, request: Request, user: SessionUser, lang: Lang) {
  const input = await readJson(request);
  const slug = typeof input?.slug === 'string' ? input.slug.trim() : '';
  if (!SIM_SLUG_RE.test(slug) || SIM_RESERVED.includes(slug)) return fail(400, '주소 이름(slug)은 영문 소문자·숫자·_·- 만 쓸 수 있습니다(new·settings 제외).');
  const f = cleanFields(input?.fields);
  const body = typeof input?.body === 'string' ? input.body : '';
  const path = simPath(lang, slug);
  if (await fileSha(env, path)) return fail(409, `같은 주소 이름(${slug})의 사례가 이미 있습니다.`);
  const order: [string, unknown][] = (['title', 'categories', 'kwp', 'modules', 'arrays', 'parking', 'youtube', 'thumbnail', 'viewer', 'related', 'visible', 'order', 'date'] as const).map((k) => [k, f[k]]);
  const text = newMd(order.filter(([k, v]) => v !== '' && v !== undefined && !(k === 'categories' && Array.isArray(v) && !v.length)), body);
  const fm = parseMd(text, path).fm;
  await checkAll(env, fm, slug, text, '');
  const title = String(fm.title);
  const res = await putFile(env, path, text, msg('저장', lang, title, user));
  await audit(env, user.id, 'sim_create', path, { title, commit: res.commit.slice(0, 7) });
  await setPostRefs(env, path, text);
  return json({ ok: true, slug, path, sha: res.sha, commit: res.commit, branch: contentBranch(env) });
}

async function update(env: Env, request: Request, user: SessionUser, lang: Lang, slug: string) {
  const input = await readJson(request);
  const sha = typeof input?.sha === 'string' ? input.sha : '';
  if (!sha) return fail(400, '사례를 연 때의 버전 정보(sha)가 없습니다. 다시 열어 주세요.');
  const fields = cleanFields(input?.fields);
  const body = typeof input?.body === 'string' ? input.body : undefined;
  const { path, file, md } = await read(env, lang, slug);
  if (file.sha !== sha) return fail(409, '다른 사람이 먼저 이 사례를 고쳤습니다. 내 변경 내용을 따로 적어 두고, 다시 연 뒤 저장해 주세요.');
  const bodyChanged = body !== undefined && body.replace(/^[\r\n]+|[\r\n]+$/g, '') !== md.body;
  const ed = editFrontMatter(md.fmText, md.fm, fields);
  if (!ed.changed.length && !bodyChanged) return json({ ok: true, unchanged: true, sha: file.sha, path, branch: contentBranch(env) });
  const text = rebuild(md, ed.fmText, bodyChanged ? body : undefined);
  const fm = parseMd(text, path).fm;
  await checkAll(env, fm, slug, text, md.fmText + md.body);
  const title = String(fm.title ?? slug);
  const res = await putFile(env, path, text, msg('저장', lang, title, user), file.sha);
  await audit(env, user.id, 'sim_save', path, { title, changed: ed.changed, body: bodyChanged, commit: res.commit.slice(0, 7) });
  await setPostRefs(env, path, text);
  return json({ ok: true, sha: res.sha, commit: res.commit, path, branch: contentBranch(env) });
}

/** 사례 삭제. 3D 파일은 다른 언어 사례가 같은 slug 를 쓰지 않을 때만 함께 지운다 */
async function remove(env: Env, request: Request, user: SessionUser, lang: Lang, slug: string) {
  const sha = new URL(request.url).searchParams.get('sha') ?? '';
  if (!sha) return fail(400, '사례를 연 때의 버전 정보(sha)가 없습니다. 다시 열어 주세요.');
  const { path, file, md } = await read(env, lang, slug);
  if (file.sha !== sha) return fail(409, '다른 사람이 먼저 이 사례를 고쳤습니다. 다시 열어 확인한 뒤 삭제해 주세요.');
  const title = String(md.fm.title ?? slug);
  const commit = await deleteFile(env, path, file.sha, msg('삭제', lang, title, user));
  const removed = await removePostUploads(env, user, path, file.text);
  const other = await fileSha(env, simPath(lang === 'ko' ? 'en' : 'ko', slug));
  if (!other) {
    // 3D 파일 = 로더(또는 이전 형식 한 파일) + 압축 조각 폴더. 한 커밋으로 지운다
    const gone = [...((await fileSha(env, viewerFile(slug))) ? [viewerFile(slug)] : []), ...(await listDir(env, partsDir(slug))).map((o) => o.path)];
    if (gone.length) {
      await commitFiles(env, await headCommit(env), gone.map((p) => ({ path: p, text: null })), `[관리자] 시뮬레이션 3D 파일 삭제: ${viewerFile(slug)} (${user.displayName})`);
      removed.push(...gone);
    }
  }
  await audit(env, user.id, 'sim_delete', path, { title, commit: commit.slice(0, 7), removed });
  return json({ ok: true, path, commit, removed, branch: contentBranch(env) });
}

// 3D 파일 저장(2026-12-08 변경, 무료 요금제 CPU 한도 때문에 큰 파일 한 번에 받기 → 조각 방식):
// 1) 브라우저가 보기 전용본을 gzip 압축해 750KB 조각으로 나누고, 조각마다 base64 문자로 POST …/viewer/part?i=N
//    → 서버는 문자 검사만 하고 그대로 GitHub blob 으로 만든다(해독·인코딩 없음). blob sha 를 돌려준다.
// 2) 마지막에 POST …/viewer {parts:[{sha,size}], size, raw, title(로더 첫 화면 제목, 선택)} → blob 크기 확인 후 로더 + 조각을 한 커밋으로 저장, 남는 옛 조각은 삭제.
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const SHA_RE = /^[0-9a-f]{40}$/;

async function savePart(env: Env, request: Request, i: number) {
  const len = Number(request.headers.get('Content-Length') ?? '0');
  const maxB64 = Math.ceil(PART_BYTES / 3) * 4;
  if (!Number.isInteger(i) || i < 0 || i >= MAX_PARTS) return fail(400, `[조각 올리기] 조각 번호가 올바르지 않습니다(0~${MAX_PARTS - 1}).`);
  if (len > maxB64) return fail(413, '[조각 올리기] 조각이 너무 큽니다.');
  const b64 = await request.text();
  if (!b64 || b64.length > maxB64 || b64.length % 4 !== 0 || !B64_RE.test(b64)) return fail(400, '[조각 올리기] 조각 형식(base64)이 올바르지 않습니다.');
  if (i === 0 && !b64.startsWith('H4sI')) return fail(400, '[조각 올리기] gzip 압축본이 아닙니다.');
  const sha = await createBlob(env, b64);
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return json({ ok: true, i, sha, size: (b64.length / 4) * 3 - pad });
}

async function commitViewer(env: Env, request: Request, user: SessionUser, lang: Lang, slug: string) {
  const input = await readJson(request);
  const parts = Array.isArray(input?.parts) ? (input.parts as { sha?: unknown; size?: unknown }[]) : [];
  const raw = Number(input?.raw);
  if (!parts.length || parts.length > MAX_PARTS) return fail(400, `[저장] 조각 수가 올바르지 않습니다(1~${MAX_PARTS}개).`);
  if (parts.some((p) => typeof p?.sha !== 'string' || !SHA_RE.test(p.sha) || !Number.isInteger(p.size) || (p.size as number) <= 0 || (p.size as number) > PART_BYTES))
    return fail(400, '[저장] 조각 정보가 올바르지 않습니다.');
  const total = parts.reduce((s, p) => s + (p.size as number), 0);
  if (total > SIM_MAX) return fail(413, `[저장] 압축본이 25MB 를 넘습니다(${(total / 1048576).toFixed(1)}MB).`);
  if (!Number.isInteger(raw) || raw <= 0 || raw > SIM_MAX) return fail(413, '[저장] 3D 파일(보기 전용본)이 25MB 를 넘습니다.');
  if (!(await fileSha(env, simPath(lang, slug)))) return fail(404, '사례를 먼저 저장해 주세요.');
  // 올린 조각이 저장소에 있고 크기가 맞는지(한 번에 확인)
  const q = await graphql<{ repository: Record<string, { byteSize: number } | null> }>(
    env,
    `query($o:String!,$n:String!){repository(owner:$o,name:$n){${parts.map((p, k) => `b${k}:object(oid:"${p.sha}"){... on Blob{byteSize}}`).join(' ')}}}`,
    { o: OWNER, n: NAME },
  );
  const miss = parts.findIndex((p, k) => q.repository[`b${k}`]?.byteSize !== p.size);
  if (miss >= 0) return fail(400, `[저장] ${miss + 1}번째 조각이 저장소에 없거나 크기가 다릅니다. 다시 올려 주세요.`);

  const path = viewerFile(slug);
  const v = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  const keep = new Set(parts.map((_, k) => partPath(slug, k)));
  const message = `[관리자] 시뮬레이션 3D 파일: ${path} (압축 ${(total / 1048576).toFixed(1)}MB, 조각 ${parts.length}개) (${user.displayName})`;
  let commit = '';
  for (let attempt = 0; ; attempt++) {
    const parent = await headCommit(env);
    const old = await listDir(env, partsDir(slug));
    const files = [
      { path, text: loaderHtml(parts.length, v, total, raw, cleanTitle(input?.title)) },
      ...parts.map((p, k) => ({ path: partPath(slug, k), sha: p.sha as string })),
      ...old.filter((o) => !keep.has(o.path)).map((o) => ({ path: o.path, text: null })),
    ];
    try {
      commit = await commitFiles(env, parent, files, message);
      break;
    } catch (e) {
      if (attempt < 2 && e instanceof ContentError && e.status === 409) continue; // 그 사이 다른 저장이 들어옴 → 새 기준으로 다시
      throw e;
    }
  }
  await audit(env, user.id, 'sim_viewer', path, { size: total, raw, parts: parts.length, commit: commit.slice(0, 7) });
  return json({ ok: true, path: `/${path}`, size: total, raw, parts: parts.length, commit, branch: contentBranch(env) });
}

export const onRequest: PagesFunction<Env> = async ({ request, env, params }) => {
  const user = await getSession(env, request);
  if (!user) return fail(401, '로그인이 필요합니다.');
  if (user.role !== 'admin') return fail(403, '관리자만 사용할 수 있는 기능입니다.');
  const parts = Array.isArray(params.path) ? params.path : params.path ? [params.path] : [];
  const [lang, slug, sub, part, ...rest] = parts;
  if (!isLang(lang) || rest.length || (slug !== undefined && !SIM_SLUG_RE.test(slug)) || (sub !== undefined && sub !== 'viewer') || (part !== undefined && part !== 'part'))
    return fail(404, '주소가 올바르지 않습니다.');
  const m = request.method;
  try {
    if (!slug) {
      if (m === 'GET') return await list(env, lang);
      if (m === 'POST') return await create(env, request, user, lang);
    } else if (sub === 'viewer') {
      if (m === 'POST' && part) return await savePart(env, request, Number(new URL(request.url).searchParams.get('i') ?? 'x'));
      if (m === 'POST') return await commitViewer(env, request, user, lang, slug);
    } else {
      if (m === 'GET') {
        const { path, file, md } = await read(env, lang, slug);
        return json({ ok: true, path, sha: file.sha, fm: md.fm, body: md.body, branch: contentBranch(env) });
      }
      if (m === 'PUT') return await update(env, request, user, lang, slug);
      if (m === 'DELETE') return await remove(env, request, user, lang, slug);
    }
    return fail(405, '지원하지 않는 요청입니다.');
  } catch (e) {
    if (e instanceof ContentError) return fail(e.status, e.message);
    throw e;
  }
};
