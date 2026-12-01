// 관리자 2단계 인증(OTP, RFC 6238 TOTP: 30초·6자리·SHA-1) + 비밀값 암호화 + 복구 코드 (명세 3절 S3)
// 인증 앱(Google Authenticator·Microsoft Authenticator 등)과 호환되는 표준 방식.
import { randomBytes, sha256Hex, toBase64Url } from './crypto';

export const TOTP_PERIOD = 30;
export const TOTP_DIGITS = 6;
export const TOTP_ISSUER = 'HANBIT Admin';
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(b: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const x of b) {
    value = (value << 8) | x;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Uint8Array {
  const clean = s.toUpperCase().replace(/[\s=-]/g, '');
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) return new Uint8Array(0);
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

/** 새 OTP 비밀값(20바이트 = base32 32자) */
export function newTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/** 30초 단계 번호 */
export function totpStep(nowMs: number): number {
  return Math.floor(nowMs / 1000 / TOTP_PERIOD);
}

export async function totpCode(secretB32: string, step: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', base32Decode(secretB32), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const msg = new Uint8Array(8);
  let s = step;
  for (let i = 7; i >= 0; i--) {
    msg[i] = s & 255;
    s = Math.floor(s / 256);
  }
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
  const off = mac[mac.length - 1] & 15;
  const bin = ((mac[off] & 127) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3];
  return String(bin % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0');
}

/**
 * 6자리 코드 확인. 휴대폰 시계 오차를 감안해 앞뒤 1단계(±30초)까지 인정.
 * 이미 쓴 단계(lastStep 이하)는 거부(같은 코드 재사용 방지). 맞으면 그 단계 번호, 틀리면 null.
 */
export async function verifyTotp(secretB32: string, code: string, nowMs: number, lastStep: number | null): Promise<number | null> {
  if (!/^\d{6}$/.test(code)) return null;
  const cur = totpStep(nowMs);
  for (const step of [cur - 1, cur, cur + 1]) {
    if (lastStep !== null && step <= lastStep) continue;
    if ((await totpCode(secretB32, step)) === code) return step;
  }
  return null;
}

export function otpauthUri(username: string, secretB32: string): string {
  const label = encodeURIComponent(`${TOTP_ISSUER}:${username}`);
  return `otpauth://totp/${label}?secret=${secretB32}&issuer=${encodeURIComponent(TOTP_ISSUER)}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD}`;
}

// ── 비밀값 암호화(AES-GCM). 키 = 환경변수 TOTP_KEY(base64url 32바이트) ──

export class TotpKeyMissing extends Error {}

function fromB64Url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

async function aesKey(keyB64?: string): Promise<CryptoKey> {
  let raw: Uint8Array;
  try {
    raw = fromB64Url(keyB64 ?? '');
  } catch {
    raw = new Uint8Array(0);
  }
  if (raw.length !== 32) throw new TotpKeyMissing('TOTP_KEY 가 없거나 형식이 올바르지 않습니다.');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(secretB32: string, keyB64?: string): Promise<string> {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(keyB64), new TextEncoder().encode(secretB32)));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return toBase64Url(out);
}

export async function decryptSecret(stored: string, keyB64?: string): Promise<string> {
  const key = await aesKey(keyB64);
  const all = fromB64Url(stored);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, key, all.slice(12));
  return new TextDecoder().decode(pt);
}

// ── 복구 코드: XXXX-XXXX 10개(헷갈리는 0·O·1·I·L 제외), 해시만 저장 ──

const RC_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const RECOVERY_COUNT = 10;

export function newRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_COUNT }, () => {
    const s = Array.from(randomBytes(8), (b) => RC_CHARS[b % RC_CHARS.length]).join('');
    return `${s.slice(0, 4)}-${s.slice(4)}`;
  });
}

/** 입력 정리: 대문자, 공백·하이픈 제거. 복구 코드 형식(8자)이 아니면 빈 문자열 */
export function normalizeRecovery(input: string): string {
  const s = input.toUpperCase().replace(/[\s-]/g, '');
  return /^[A-Z0-9]{8}$/.test(s) ? s : '';
}

export function recoveryHash(normalized: string): Promise<string> {
  return sha256Hex(`hb-recovery:${normalized}`);
}
