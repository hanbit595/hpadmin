// 시뮬레이션 사례(홍보센터 > 시뮬레이션, 화면·서버 공통). 규칙 출처: hopage build/cms_sim.py
import { CATEGORIES, type Lang } from './boards';

/** 사례 파일 이름(slug): 영문 소문자·숫자·_·- (빌드 SLUG). 화면 주소와 겹치는 new·settings 는 쓰지 않는다 */
export const SIM_SLUG_RE = /^[a-z0-9_-]{1,60}$/;
export const SIM_RESERVED = ['new', 'settings'];
/** 3D 파일: uploads/sim/<slug>.html, 25MB 이하, 원본 사진 흔적 금지(빌드 check_sim_files) */
export const SIM_MAX = 25 * 1024 * 1024;
export const SIM_BANNED = ['reference_photos', 'data:image/jpeg'];
export const RELATED_RE = /^\/(en\/)?board\/media\/[\w.-]+\.html$/;
export const CAT_EN: Record<string, string> = { 태양광발전장치: 'PV System', BIPV: 'BIPV', 주차장태양광: 'Solar Carport', 기타: 'Others' };

export function simDir(lang: Lang): string {
  return lang === 'en' ? 'cms/en/simulation' : 'cms/simulation';
}

export function simPath(lang: Lang, slug: string): string {
  return `${simDir(lang)}/${slug}.md`;
}

/** 저장소 경로(앞 / 없음). 국·영 같은 slug 는 같은 3D 파일을 쓴다 */
export function viewerFile(slug: string): string {
  return `uploads/sim/${slug}.html`;
}

/** 유튜브 주소 → 영상 ID (cms_sim.youtube_id 와 같은 규칙). 아니면 null */
export function youtubeId(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  let vid = '';
  if (host === 'youtu.be') vid = u.pathname.replace(/^\/+/, '').split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') vid = u.searchParams.get('v') ?? '';
    else vid = /^\/(?:embed|shorts|live|v)\/([^/?#]+)/.exec(u.pathname)?.[1] ?? '';
  }
  return /^[A-Za-z0-9_-]{6,20}$/.test(vid) ? vid : null;
}

const NUM_KEYS = ['kwp', 'modules', 'arrays', 'parking'] as const;

/** 머리말 검사(빌드 실패 조건과 같음). 문제가 있으면 한국어 문구 */
export function checkSim(fm: Record<string, unknown>, slug: string): string | null {
  if (!SIM_SLUG_RE.test(slug) || SIM_RESERVED.includes(slug)) return '주소 이름(slug)은 영문 소문자·숫자·_·- 만 쓸 수 있습니다(new·settings 제외).';
  if (typeof fm.title !== 'string' || !fm.title.trim()) return '현장명을 입력해 주세요.';
  const cats = typeof fm.categories === 'string' ? [fm.categories] : (fm.categories ?? []);
  if (!Array.isArray(cats) || cats.some((c) => !(CATEGORIES as readonly unknown[]).includes(c))) return `분류는 ${CATEGORIES.join(', ')} 중에서 골라 주세요.`;
  if (!youtubeId(String(fm.youtube ?? ''))) return '유튜브 영상 주소를 넣어 주세요(예: https://youtu.be/…).';
  for (const k of NUM_KEYS) {
    const v = fm[k];
    if (v === undefined || v === null || v === '') continue;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return `${k} 는 0 이상의 숫자여야 합니다.`;
  }
  if (fm.order !== undefined && fm.order !== null && fm.order !== '' && (typeof fm.order !== 'number' || !Number.isFinite(fm.order)))
    return '순서는 숫자여야 합니다.';
  if (fm.visible !== undefined && typeof fm.visible !== 'boolean') return '노출 값이 올바르지 않습니다.';
  const thumb = String(fm.thumbnail ?? '').trim();
  if (thumb && (!thumb.startsWith('/uploads/') || thumb.includes('..'))) return '썸네일은 /uploads/ 로 시작해야 합니다.';
  const viewer = String(fm.viewer ?? '').trim();
  if (viewer && viewer !== `/${viewerFile(slug)}`) return `3D 파일 주소는 /${viewerFile(slug)} 이어야 합니다.`;
  const related = String(fm.related ?? '').trim();
  if (related && !RELATED_RE.test(related)) return '관련 시공사례는 /board/media/<번호>.html 형식이어야 합니다.';
  const date = String(fm.date ?? '').trim();
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return '날짜는 YYYY-MM-DD 형식이어야 합니다.';
  return null;
}

/** 3D 파일 안전 검사(빌드와 같음). 문제가 있으면 한국어 문구 */
export function checkViewer(text: string, size: number): string | null {
  if (size > SIM_MAX) return `3D 파일이 25MB 를 넘습니다(${(size / 1048576).toFixed(1)}MB).`;
  const bad = SIM_BANNED.filter((w) => text.includes(w));
  if (bad.length) return `3D 파일에 원본 사진 흔적(${bad.join(', ')})이 남아 있어 저장할 수 없습니다.`;
  if (!/^\s*(<!doctype html|<html)/i.test(text)) return 'HTML 파일이 아닙니다.';
  return null;
}
