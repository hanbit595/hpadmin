// POST /api/auth/mfa {code} — 관리자 로그인 2단계(OTP) (명세 3절 S3)
// - 등록(enroll): 인증 앱에 추가한 뒤 6자리 코드로 확인 → OTP 저장 + 복구 코드 10개(이때 한 번만 보여 줌) + 세션 발급
// - 확인(otp): 6자리 코드 또는 복구 코드(XXXX-XXXX, 1회용) → 세션 발급
// 틀리면 계정 실패 횟수(5회 잠금)·IP 실패 횟수에 더한다. 대기 상태는 5분·5회까지.
import { sha256Hex } from '../../../server/crypto';
import { clientIp, fail, json, readJson, str, type Env } from '../../../server/http';
import { MFA_COOKIE, MFA_MAX_ATTEMPTS, clearMfaCookie, ipBlocked, lockMessage, userFail } from '../../../server/loginguard';
import { auditStmt, createSession, getCookie, sessionCookie } from '../../../server/session';
import { TotpKeyMissing, decryptSecret, newRecoveryCodes, normalizeRecovery, recoveryHash, verifyTotp } from '../../../server/totp';

interface Row {
  challenge_id: string;
  kind: 'otp' | 'enroll';
  pending_secret: string | null;
  remember: number;
  attempts: number;
  id: number;
  username: string;
  display_name: string;
  role: 'admin' | 'editor';
  active: number;
  locked_until: number | null;
  must_change: number;
  totp_secret: string | null;
  totp_last_step: number | null;
}

const BAD_CODE = 'OTP 코드가 올바르지 않습니다. 인증 앱의 6자리 숫자를 다시 확인해 주세요.';
const EXPIRED = '인증 시간이 지났습니다. 처음부터 다시 로그인해 주세요.';

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const body = await readJson(request);
  if (!body) return fail(400, '요청 형식이 올바르지 않습니다.');
  const input = str(body.code).trim();
  if (!input || input.length > 20) return fail(400, 'OTP 코드를 입력해 주세요.');

  const ip = clientIp(request);
  const now = Date.now();
  const blocked = await ipBlocked(env, ip, now);
  if (blocked) return blocked;

  const token = getCookie(request, MFA_COOKIE);
  if (!token || token.length > 100) return fail(401, EXPIRED, { restart: true }, { 'Set-Cookie': clearMfaCookie() });
  const row = await env.DB.prepare(
    `SELECT c.id AS challenge_id, c.kind, c.pending_secret, c.remember, c.attempts,
            u.id, u.username, u.display_name, u.role, u.active, u.locked_until, u.must_change, u.totp_secret, u.totp_last_step
       FROM login_challenges c JOIN users u ON u.id = c.user_id
      WHERE c.token_hash = ? AND c.expires_at > ?`,
  )
    .bind(await sha256Hex(token), now)
    .first<Row>();
  if (!row || !row.active || row.role !== 'admin') return fail(401, EXPIRED, { restart: true }, { 'Set-Cookie': clearMfaCookie() });
  if (row.locked_until && row.locked_until > now)
    return fail(423, lockMessage(row.locked_until - now, false), { lockedUntil: row.locked_until, restart: true }, { 'Set-Cookie': clearMfaCookie() });

  const digits = input.replace(/\s/g, '');
  let step: number | null = null;
  let recoveryId: number | null = null;
  let secretEnc: string | null = null;
  try {
    if (row.kind === 'enroll') {
      secretEnc = row.pending_secret;
      if (secretEnc) step = await verifyTotp(await decryptSecret(secretEnc, env.TOTP_KEY), digits, now, null);
    } else if (/^\d{6}$/.test(digits)) {
      if (row.totp_secret) step = await verifyTotp(await decryptSecret(row.totp_secret, env.TOTP_KEY), digits, now, row.totp_last_step);
    } else {
      const rc = normalizeRecovery(input);
      if (rc) {
        const hit = await env.DB.prepare('SELECT id FROM recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL')
          .bind(row.id, await recoveryHash(rc))
          .first<{ id: number }>();
        recoveryId = hit?.id ?? null;
      }
    }
  } catch (e) {
    if (e instanceof TotpKeyMissing) return fail(500, '서버 설정(TOTP_KEY)이 없어 관리자 로그인을 할 수 없습니다. 개발 담당에게 알려 주세요.');
    throw e;
  }

  if (step === null && recoveryId === null) {
    // 대기 상태 시도 횟수: 5회 넘으면 처음부터
    const c = await env.DB.prepare('UPDATE login_challenges SET attempts = attempts + 1 WHERE id = ? RETURNING attempts')
      .bind(row.challenge_id)
      .first<{ attempts: number }>();
    const restart = (c?.attempts ?? MFA_MAX_ATTEMPTS) >= MFA_MAX_ATTEMPTS;
    if (restart) await env.DB.prepare('DELETE FROM login_challenges WHERE id = ?').bind(row.challenge_id).run();
    const res = await userFail(env, row, ip, now, 'bad_otp', restart ? `${BAD_CODE} (시도 횟수를 넘어 처음부터 다시 로그인해야 합니다)` : BAD_CODE, { restart });
    if (res.status === 423 || restart) res.headers.set('Set-Cookie', clearMfaCookie());
    return res;
  }

  // 통과 → 세션 발급(mfa = 1)
  const remember = row.remember === 1;
  const session = await createSession(env, row.id, remember, request.headers.get('User-Agent') ?? '', true);
  const stmts = [
    env.DB.prepare('DELETE FROM login_challenges WHERE user_id = ? OR expires_at <= ?').bind(row.id, now),
    env.DB.prepare('UPDATE users SET failed_count = 0, locked_until = NULL WHERE id = ?').bind(row.id),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
    session.stmt,
  ];
  let recoveryCodes: string[] | undefined;
  let recoveryLeft: number | undefined;
  if (row.kind === 'enroll') {
    recoveryCodes = newRecoveryCodes();
    stmts.push(
      env.DB.prepare('UPDATE users SET totp_secret = ?, totp_last_step = ?, updated_at = ? WHERE id = ?').bind(secretEnc, step, now, row.id),
      env.DB.prepare('DELETE FROM recovery_codes WHERE user_id = ?').bind(row.id),
      ...(await Promise.all(
        recoveryCodes.map(async (c) =>
          env.DB.prepare('INSERT INTO recovery_codes (user_id, code_hash) VALUES (?, ?)').bind(row.id, await recoveryHash(normalizeRecovery(c))),
        ),
      )),
      auditStmt(env, row.id, 'mfa_enroll', row.username, { ip }),
    );
  } else if (step !== null) {
    stmts.push(env.DB.prepare('UPDATE users SET totp_last_step = ? WHERE id = ?').bind(step, row.id));
  } else {
    stmts.push(
      env.DB.prepare('UPDATE recovery_codes SET used_at = ? WHERE id = ? AND used_at IS NULL').bind(now, recoveryId),
      auditStmt(env, row.id, 'mfa_recovery', row.username, { ip }),
    );
  }
  stmts.push(auditStmt(env, row.id, 'login_success', row.username, { remember, ip, mfa: row.kind === 'enroll' ? 'enroll' : step !== null ? 'otp' : 'recovery' }));
  await env.DB.batch(stmts);

  if (recoveryId !== null) {
    const left = await env.DB.prepare('SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id = ? AND used_at IS NULL')
      .bind(row.id)
      .first<{ n: number }>();
    recoveryLeft = left?.n ?? 0;
  }

  const res = json(
    {
      ok: true,
      user: { username: row.username, displayName: row.display_name, role: row.role, mustChange: row.must_change === 1 },
      ...(recoveryCodes ? { recoveryCodes } : {}),
      ...(recoveryLeft !== undefined ? { recoveryLeft } : {}),
    },
    200,
  );
  res.headers.append('Set-Cookie', sessionCookie(session.token, session.maxAgeSec));
  res.headers.append('Set-Cookie', clearMfaCookie());
  return res;
};
