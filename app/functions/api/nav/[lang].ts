// 왼쪽 메뉴(관리자 전용, 편집자는 _middleware 에서 403). GET /api/nav/{lang}
// menu.yml 대·소분류 + 각 항목의 편집 화면 키 + 숨김 여부(visible: false, FAQ·견적문의·시뮬레이션 공개 스위치)
import { parse } from 'yaml';
import { isLang } from '../../../shared/boards';
import { buildNav } from '../../../shared/menunav';
import { ContentError, NAME, OWNER, contentBranch, graphql } from '../../../server/content';
import { fail, json, type Env } from '../../../server/http';
import { getSession } from '../../../server/session';

type Blob = { text: string | null } | null;
type Q = { repository: { menu: Blob; faq: Blob; site: Blob; free: { entries: { name: string }[] } | null } };

const yamlOf = (b: Blob): Record<string, unknown> => {
  try {
    const d = parse(b?.text ?? '');
    return d && typeof d === 'object' ? (d as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  if (!(await getSession(env, request))) return fail(401, '로그인이 필요합니다.');
  const lang = String(params.lang ?? '');
  if (!isLang(lang)) return fail(404, '화면 주소가 올바르지 않습니다.');
  const branch = contentBranch(env);
  const p = lang === 'en' ? 'en/' : '';
  try {
    const q = await graphql<Q>(
      env,
      `query($o:String!,$n:String!,$m:String!,$f:String!,$s:String!,$d:String!){repository(owner:$o,name:$n){
        menu:object(expression:$m){... on Blob{text}}
        faq:object(expression:$f){... on Blob{text}}
        site:object(expression:$s){... on Blob{text}}
        free:object(expression:$d){... on Tree{entries{name}}}}}`,
      {
        o: OWNER,
        n: NAME,
        m: `${branch}:cms/${p}settings/menu.yml`,
        f: `${branch}:cms/${p}faq.yml`,
        s: `${branch}:cms/${p}settings/site.yml`,
        d: `${branch}:cms/${p}free`,
      },
    );
    const r = q.repository;
    if (!r.menu?.text) return fail(404, `저장소(${branch})에 cms/${p}settings/menu.yml 이 없습니다.`);
    const site = yamlOf(r.site);
    const free = new Set((r.free?.entries ?? []).filter((e) => e.name.endsWith('.md')).map((e) => e.name.slice(0, -3)));
    let groups;
    try {
      groups = buildNav(r.menu.text, free, { faq: yamlOf(r.faq).public === true, inquiry: site.inquiry_public === true, sim: site.simulation_public === true });
    } catch {
      return fail(422, '메뉴 파일(menu.yml)을 읽지 못했습니다.');
    }
    return json({ ok: true, groups, branch });
  } catch (e) {
    if (e instanceof ContentError) return fail(e.status, e.message);
    throw e;
  }
};
