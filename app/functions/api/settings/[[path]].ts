// GET·PUT /api/settings/{ko|en}/{menu|site|popups} : 사이트 설정 읽기·저장 (명세 6-3절).
// GET·PUT /api/settings/inquiry : 문의 설정(견적문의 알림 받는 주소, D1 app_settings). 3-2f
// 관리자 전용: 권한 확인은 api/_middleware.ts(로그인 없음 401, 편집자 403).
import { EMAIL_RE, getSetting, setSettingStmt } from '../../../server/appsettings';
import { SETTING_NAMES, docRoute } from '../../../server/docsave';
import { fail, json, readJson, type Env } from '../../../server/http';
import { auditStmt, getSession } from '../../../server/session';

type SEnv = Env & { NOTIFY_EMAIL?: string; RESEND_API_KEY?: string; MAIL_FROM?: string };

export const onRequest: PagesFunction<SEnv> = async ({ request, env, params }) => {
  const user = await getSession(env, request);
  if (!user) return fail(401, '로그인이 필요합니다.');
  if (user.role !== 'admin') return fail(403, '관리자만 사용할 수 있는 기능입니다.');
  const parts = Array.isArray(params.path) ? params.path : params.path ? [params.path] : [];
  if (parts[0] === 'inquiry' && parts.length === 1) {
    if (request.method === 'GET') {
      const email = await getSetting(env, 'notify_email');
      return json({ ok: true, email, envEmail: !!env.NOTIFY_EMAIL?.trim(), hasKey: !!env.RESEND_API_KEY, hasFrom: !!env.MAIL_FROM?.trim() });
    }
    if (request.method === 'PUT') {
      const input = await readJson(request);
      const email = typeof input?.email === 'string' ? input.email.trim() : null;
      if (email === null) return fail(400, '입력 값이 올바르지 않습니다.');
      if (email && (email.length > 120 || !EMAIL_RE.test(email))) return fail(400, '메일 주소 형식이 올바르지 않습니다(예: name@example.com, 1개만).');
      const before = await getSetting(env, 'notify_email');
      if (before === email) return json({ ok: true, unchanged: true, email });
      await env.DB.batch([
        setSettingStmt(env, 'notify_email', email, user.id),
        auditStmt(env, user.id, 'settings_save', 'inquiry/notify_email', { label: '문의 설정(알림 받는 주소)', before, after: email }),
      ]);
      return json({ ok: true, email });
    }
    return fail(405, '지원하지 않는 요청입니다.');
  }
  return docRoute(env, request, user, params, SETTING_NAMES);
};
