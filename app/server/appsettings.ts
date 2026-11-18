// 관리자 설정 값(D1 app_settings, 마이그레이션 0005). 지금은 notify_email(견적문의 알림 받는 주소)만.
import type { Env } from './http';

export type SettingKey = 'notify_email';

export const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]{2,}$/;

export async function getSetting(env: Env, key: SettingKey): Promise<string> {
  const row = await env.DB.prepare('SELECT value FROM app_settings WHERE key = ?').bind(key).first<{ value: string }>();
  return (row?.value ?? '').trim();
}

/** 빈 값이면 지운다 */
export function setSettingStmt(env: Env, key: SettingKey, value: string, userId: number) {
  if (!value) return env.DB.prepare('DELETE FROM app_settings WHERE key = ?').bind(key);
  return env.DB.prepare(
    'INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at',
  ).bind(key, value, userId, Date.now());
}
