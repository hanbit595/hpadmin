// 응답 도우미·보안 헤더 (명세 3절)
export interface Env {
  DB: D1Database;
  GITHUB_TOKEN?: string;
  /** 게시판 저장 대상 hopage 브랜치(3-2c: admin-dev, 3-2f: main) */
  CONTENT_BRANCH?: string;
  /** 관리자 OTP 비밀값 암호화 키(base64url 32바이트, 비밀 환경변수). S3 */
  TOTP_KEY?: string;
}

export const SECURITY_HEADERS: Record<string, string> = {
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Cache-Control': 'no-store',
};

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

export function fail(status: number, error: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}): Response {
  return json({ ok: false, error, ...extra }, status, headers);
}

export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await request.json();
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

export function clientIp(request: Request): string {
  return request.headers.get('CF-Connecting-IP') ?? '';
}
