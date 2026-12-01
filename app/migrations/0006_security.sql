-- 보안 묶음(S3, 2026-12): 관리자 2단계 인증(OTP)·IP별 로그인 실패 제한·로그인 유지 14일 (명세 3절)

-- 관리자 OTP: 비밀값은 AES-GCM 암호문(base64url), 암호화 키는 환경변수 TOTP_KEY. NULL 이면 미등록
ALTER TABLE users ADD COLUMN totp_secret TEXT;
-- 마지막으로 통과한 30초 단계(같은 코드를 다시 쓰지 못하게)
ALTER TABLE users ADD COLUMN totp_last_step INTEGER;

-- 1 = OTP 확인을 거쳐 만든 세션. 관리자(admin)는 mfa = 1 인 세션만 유효(편집자→관리자로 바뀐 세션도 자동 무효)
ALTER TABLE sessions ADD COLUMN mfa INTEGER NOT NULL DEFAULT 0;

-- 복구 코드(휴대폰 분실 대비, 1회용 10개). 코드 원문은 저장하지 않고 SHA-256 해시만
CREATE TABLE recovery_codes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash  TEXT    NOT NULL,
  used_at    INTEGER
);
CREATE INDEX idx_recovery_user ON recovery_codes(user_id);

-- 비밀번호 확인 뒤 OTP 입력을 기다리는 상태(5분). 토큰은 쿠키 __Host-hb_mfa, D1 에는 해시만
CREATE TABLE login_challenges (
  id             TEXT    PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash     TEXT    NOT NULL UNIQUE,
  kind           TEXT    NOT NULL CHECK (kind IN ('otp', 'enroll')),
  pending_secret TEXT,
  remember       INTEGER NOT NULL DEFAULT 0,
  attempts       INTEGER NOT NULL DEFAULT 0,
  expires_at     INTEGER NOT NULL,
  created_at     INTEGER NOT NULL
);
CREATE INDEX idx_challenges_expires ON login_challenges(expires_at);

-- IP별 로그인 실패 기록(10분 안에 20회 넘으면 그 IP 의 로그인 차단)
CREATE TABLE login_ip_fails (
  ip TEXT    NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX idx_ip_fails ON login_ip_fails(ip, at);

-- 로그인 유지 30일 → 14일: 이미 발급된 세션도 14일을 넘지 않게
UPDATE sessions SET expires_at = MIN(expires_at, created_at + 14 * 86400000);

-- 기존 관리자 세션은 OTP 를 거치지 않았으므로 끝낸다(다음 로그인 때 OTP 등록)
DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE role = 'admin');
