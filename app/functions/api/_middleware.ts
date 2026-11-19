// /api/* 공통: POST 등 출처 확인, 관리자 전용 경로 권한 확인, 오류 처리, 보안 헤더 (명세 3절)
import { SECURITY_HEADERS, fail, type Env } from '../../server/http';
import { getSession } from '../../server/session';

/**
 * 편집자(editor)가 쓸 수 있는 API(게시판 6종 + 로그인·내 계정 + 대시보드 읽기). 그 밖의 경로는 읽기·쓰기 모두 관리자 전용(편집자 403).
 * 새로 만드는 API 는 여기에 넣지 않으면 자동으로 관리자 전용이 된다.
 */
const EDITOR_ALLOWED = ['/api/auth', '/api/posts', '/api/uploads', '/api/health', '/api/site/summary', '/api/deploy/status'];
/** 관리자 화면 주소(자기 주소 외에 허용, 3-2f 운영 전환) */
const ALLOWED_ORIGINS = ['https://admin.hanbitinnotech.com', 'https://hanbit-admin.pages.dev'];

export const onRequest: PagesFunction<Env> = async (ctx) => {
  const { request, env } = ctx;
  let res: Response;

  // 홈페이지 견적문의 받기는 공개 API: 출처 확인(CORS)·응답 헤더를 그 함수가 직접 한다(3-2f)
  if (new URL(request.url).pathname === '/api/inquiry') return ctx.next();

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const origin = request.headers.get('Origin');
    const self = new URL(request.url).origin;
    if (!origin || (origin !== self && !ALLOWED_ORIGINS.includes(origin))) {
      return withHeaders(fail(403, '허용되지 않은 주소에서 보낸 요청입니다.'));
    }
  }

  try {
    const path = new URL(request.url).pathname;
    if (!path.startsWith('/api/auth/')) {
      const user = await getSession(env, request);
      // 임시 비밀번호 계정: 비밀번호를 바꾸기 전에는 다른 기능을 쓰지 못한다(3-2e)
      if (user?.mustChange) return withHeaders(fail(403, '임시 비밀번호입니다. 먼저 비밀번호를 변경해 주세요.', { mustChange: true }));
      if (user && user.role !== 'admin' && !EDITOR_ALLOWED.some((p) => path === p || path.startsWith(`${p}/`)))
        return withHeaders(fail(403, '관리자만 사용할 수 있는 기능입니다.'));
    }
    res = await ctx.next();
  } catch (e) {
    console.error('API 오류', e instanceof Error ? e.message : e);
    res = fail(500, '서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.');
  }
  return withHeaders(res);
};

function withHeaders(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  return out;
}
