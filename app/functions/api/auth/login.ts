// POST /api/auth/login (명세 3·6절, S3)
// 1단계: 아이디·비밀번호 확인. 편집자는 바로 세션 발급.
// 관리자는 OTP 2단계로 넘어간다 → 응답 {ok, mfa:'otp'} 또는 등록 전이면 {ok, mfa:'enroll', secret, otpauth} + 쿠키 __Host-hb_mfa(5분)
import { DUMMY_HASH, DUMMY_SALT, randomBytes, sha256Hex, toBase64Url, verifyPassword } from '../../../server/crypto';
import { clientIp, fail, json, readJson, str, type Env } from '../../../server/http';
import { MFA_TTL_MS, ipBlocked, ipFailStmts, lockMessage, mfaCookie, userFail } from '../../../server/loginguard';
import { audit, auditStmt, createSession, sessionCookie } from '../../../server/session';
import { TotpKeyMissing, encryptSecret, newTotpSecret, otpauthUri } from '../../../server/totp';

const BAD_LOGIN = '아이디 또는 비밀번호가 올바르지 않습니다.';

interface UserRow {
  id: number;
  username: string;
  display_name: string;
  role: 'admin' | 'editor';
  password_hash: string;
  password_salt: string;
  active: number;
  failed_count: number;
  locked_until: number | null;
  must_change: number;
  totp_secret: string | null;
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const body = await readJson(request);
  if (!body) return fail(400, '요청 형식이 올바르지 않습니다.');
  const username = str(body.username).trim();
  const password = str(body.password);
  const remember = body.remember === true;
  if (!username || !password) return fail(400, '아이디와 비밀번호를 입력해 주세요.');
  if (username.length > 64 || password.length > 256) return fail(400, BAD_LOGIN);

  const ip = clientIp(request);
  const now = Date.now();
  const blocked = await ipBlocked(env, ip, now);
  if (blocked) return blocked;

  const user = await env.DB.prepare('SELECT * FROM users WHERE username = ?').bind(username).first<UserRow>();

  if (!user) {
    await verifyPassword(password, DUMMY_SALT, DUMMY_HASH); // 응답 시간 맞춤
    await env.DB.batch([auditStmt(env, null, 'login_fail', username, { reason: 'no_user', ip }), ...ipFailStmts(env, ip, now)]);
    return fail(401, BAD_LOGIN);
  }

  if (user.locked_until && user.locked_until > now) {
    await env.DB.batch([auditStmt(env, user.id, 'login_blocked', user.username, { ip }), ...ipFailStmts(env, ip, now)]);
    return fail(423, lockMessage(user.locked_until - now, false), { lockedUntil: user.locked_until });
  }

  const ok = await verifyPassword(password, user.password_salt, user.password_hash);
  if (!ok) return userFail(env, user, ip, now, 'bad_password', BAD_LOGIN);

  if (!user.active) {
    await audit(env, user.id, 'login_fail', user.username, { reason: 'inactive', ip });
    return fail(403, '사용이 중지된 계정입니다. 관리자에게 문의해 주세요.');
  }

  // 관리자: OTP 2단계. 실패 횟수는 OTP 까지 통과해야 0으로 되돌린다(비밀번호만 아는 사람이 OTP 를 무한히 시도하지 못하게)
  if (user.role === 'admin') {
    const token = toBase64Url(randomBytes(32));
    const enroll = !user.totp_secret;
    let secret = '';
    let pending: string | null = null;
    if (enroll) {
      secret = newTotpSecret();
      try {
        pending = await encryptSecret(secret, env.TOTP_KEY);
      } catch (e) {
        if (e instanceof TotpKeyMissing) return fail(500, '서버 설정(TOTP_KEY)이 없어 관리자 로그인을 할 수 없습니다. 개발 담당에게 알려 주세요.');
        throw e;
      }
    }
    await env.DB.batch([
      env.DB.prepare('DELETE FROM login_challenges WHERE user_id = ? OR expires_at <= ?').bind(user.id, now),
      env.DB.prepare(
        'INSERT INTO login_challenges (id, user_id, token_hash, kind, pending_secret, remember, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(crypto.randomUUID(), user.id, await sha256Hex(token), enroll ? 'enroll' : 'otp', pending, remember ? 1 : 0, now + MFA_TTL_MS, now),
    ]);
    const headers = { 'Set-Cookie': mfaCookie(token, MFA_TTL_MS / 1000) };
    if (enroll) return json({ ok: true, mfa: 'enroll', secret, otpauth: otpauthUri(user.username, secret) }, 200, headers);
    return json({ ok: true, mfa: 'otp' }, 200, headers);
  }

  const session = await createSession(env, user.id, remember, request.headers.get('User-Agent') ?? '');
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET failed_count = 0, locked_until = NULL WHERE id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
    session.stmt,
    auditStmt(env, user.id, 'login_success', user.username, { remember, ip }),
  ]);

  return json(
    { ok: true, user: { username: user.username, displayName: user.display_name, role: user.role, mustChange: user.must_change === 1 } },
    200,
    { 'Set-Cookie': sessionCookie(session.token, session.maxAgeSec) },
  );
};
