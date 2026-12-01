// 로그인 실패 처리 공통: 계정별 5회 잠금 + IP별 실패 제한 + 2단계 인증 대기 쿠키 (명세 3절 S3)
import { fail, type Env } from './http';
import { auditStmt } from './session';

export const MAX_FAILS = 5;
export const LOCK_MS = 10 * 60 * 1000;
/** 같은 IP 에서 10분 안에 20회 넘게 틀리면 그 IP 의 로그인을 막는다(여러 계정을 돌려 가며 맞히는 공격 대비) */
export const IP_WINDOW_MS = 10 * 60 * 1000;
export const IP_MAX_FAILS = 20;

export const MFA_COOKIE = '__Host-hb_mfa';
export const MFA_TTL_MS = 5 * 60 * 1000;
export const MFA_MAX_ATTEMPTS = 5;

export function lockMessage(remainMs: number, justLocked: boolean): string {
  const min = Math.max(1, Math.ceil(remainMs / 60000));
  return justLocked
    ? `비밀번호 또는 OTP 를 ${MAX_FAILS}회 잘못 입력하여 로그인이 10분 동안 잠겼습니다. 약 ${min}분 후에 다시 시도해 주세요.`
    : `로그인이 잠겨 있습니다. 약 ${min}분 후에 다시 시도해 주세요.`;
}

/** 이 IP 가 막혀 있으면 429 응답, 아니면 null */
export async function ipBlocked(env: Env, ip: string, now: number): Promise<Response | null> {
  if (!ip) return null;
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM login_ip_fails WHERE ip = ? AND at > ?')
    .bind(ip, now - IP_WINDOW_MS)
    .first<{ n: number }>();
  if ((row?.n ?? 0) < IP_MAX_FAILS) return null;
  await auditStmt(env, null, 'login_ip_blocked', ip, { ip }).run();
  return fail(429, '이 접속 위치에서 로그인 실패가 너무 많아 잠시 막았습니다. 10분쯤 뒤에 다시 시도해 주세요.');
}

/** IP 실패 1건 기록 + 오래된 기록 정리 */
export function ipFailStmts(env: Env, ip: string, now: number) {
  if (!ip) return [];
  return [
    env.DB.prepare('INSERT INTO login_ip_fails (ip, at) VALUES (?, ?)').bind(ip, now),
    env.DB.prepare('DELETE FROM login_ip_fails WHERE at <= ?').bind(now - IP_WINDOW_MS),
  ];
}

/**
 * 계정 실패 1회(비밀번호 또는 OTP). 5회째면 10분 잠금 → 423, 아니면 401.
 * reason: bad_password | bad_otp. message: 401 일 때 보여 줄 문구.
 */
export async function userFail(
  env: Env,
  user: { id: number; username: string },
  ip: string,
  now: number,
  reason: string,
  message: string,
  extra: Record<string, unknown> = {},
): Promise<Response> {
  const row = await env.DB.prepare('UPDATE users SET failed_count = failed_count + 1 WHERE id = ? RETURNING failed_count')
    .bind(user.id)
    .first<{ failed_count: number }>();
  const count = row?.failed_count ?? MAX_FAILS;
  if (count >= MAX_FAILS) {
    const lockedUntil = now + LOCK_MS;
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET failed_count = 0, locked_until = ? WHERE id = ?').bind(lockedUntil, user.id),
      env.DB.prepare('DELETE FROM login_challenges WHERE user_id = ?').bind(user.id),
      auditStmt(env, user.id, 'login_locked', user.username, { reason, count, ip }),
      ...ipFailStmts(env, ip, now),
    ]);
    return fail(423, lockMessage(LOCK_MS, true), { lockedUntil, ...extra });
  }
  await env.DB.batch([
    auditStmt(env, user.id, reason === 'bad_otp' ? 'mfa_fail' : 'login_fail', user.username, { reason, count, ip }),
    ...ipFailStmts(env, ip, now),
  ]);
  return fail(401, message, extra);
}

export function mfaCookie(token: string, maxAgeSec: number): string {
  return `${MFA_COOKIE}=${token}; Max-Age=${maxAgeSec}; Path=/; HttpOnly; Secure; SameSite=Strict`;
}

export function clearMfaCookie(): string {
  return `${MFA_COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Strict`;
}
