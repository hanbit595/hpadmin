// 왼쪽 메뉴 구성(국문·영문 같음)과 주소 규칙: /{lang}/{key}, 대시보드는 /{lang}
export type Lang = 'ko' | 'en';
export type CountKey = 'notice' | 'media' | 'library' | 'cert';

export interface MenuItem {
  key: string;
  ko: string;
  en?: string; // 영문 모드에서 괄호로 병기
  count?: CountKey;
  stage?: string; // 만들 단계
}

export interface MenuGroup {
  title: string;
  adminOnly?: boolean;
  items: MenuItem[];
}

// 화면 목록(제목·주소 확인용). 왼쪽 메뉴는 관리자 = 홈페이지 menu.yml(/api/nav) + 맨 아래 "관리",
// 편집자 = 대시보드 + 게시판 3종(EDITOR_BOARDS) + 내 계정
export const BOARDS: MenuGroup = {
  title: '게시판',
  items: [
    { key: 'notice', ko: '회사소식', en: 'News', count: 'notice', stage: '3-2c' },
    { key: 'media', ko: '시공사례', en: 'Projects', count: 'media', stage: '3-2c' },
    { key: 'library', ko: 'E-Catalog', count: 'library', stage: '3-2c' },
  ],
};
export const DASHBOARD: MenuGroup = { title: '', items: [{ key: '', ko: '대시보드', en: 'Dashboard' }] };
/** 홈페이지 메뉴에 없는 관리 화면(맨 아래). 내 계정만 편집자도 */
export const ADMIN_TAIL: MenuGroup = {
  title: '관리',
  items: [
    { key: 'menu', ko: '메뉴', en: 'Menu', stage: '3-2d' },
    { key: 'site', ko: '회사정보', en: 'Company Info', stage: '3-2d' },
    { key: 'popups', ko: '팝업', en: 'Popup', stage: '3-2d' },
    { key: 'audit', ko: '수정 기록' },
    { key: 'account', ko: '내 계정' },
    { key: 'users', ko: '직원 계정' },
  ],
};
export const MENU: MenuGroup[] = [
  DASHBOARD,
  BOARDS,
  { title: '홍보센터', adminOnly: true, items: [{ key: 'sim', ko: '시뮬레이션', en: 'Simulation' }] },
  {
    title: '회사 페이지',
    items: [
      { key: 'cert', ko: '인증 및 수상', en: 'Certifications', count: 'cert', stage: '3-2d' },
      { key: 'history', ko: '연혁', en: 'History', stage: '3-2d' },
      { key: 'hanbit', ko: '회사소개', en: 'About Us', stage: '3-2d' },
      { key: 'location', ko: 'Contact', stage: '3-2d' },
      { key: 'faq', ko: 'FAQ' },
    ],
  },
  // 사업분야·제품·탄소중립·정부지원·ESG 페이지 본문(cms/free): /{lang}/free/{이름}, 새 페이지: /{lang}/newpage/{대메뉴 순서}
  { title: '', adminOnly: true, items: [{ key: 'free', ko: '페이지 편집' }, { key: 'newpage', ko: '새 페이지 만들기' }] },
  // 문의함(문의 설정은 그 안의 탭: /{lang}/inquiries/settings)
  { title: '문의', items: [{ key: 'inquiries', ko: '문의함' }] },
  ADMIN_TAIL,
];

/** 편집자(직원)가 쓸 수 있는 화면: 대시보드·게시판 3종(국·영)·내 계정. 그 밖(앞으로 만들 화면 포함)은 관리자 전용 */
const EDITOR_KEYS = new Set(['', 'notice', 'media', 'library', 'account']);
export function editorCan(key: string): boolean {
  return EDITOR_KEYS.has(key.split('/')[0]);
}

export function label(item: MenuItem, lang: Lang): string {
  return lang === 'en' && item.en ? `${item.ko} (${item.en})` : item.ko;
}

export function findItem(key: string): { item: MenuItem; group: MenuGroup } | null {
  for (const group of MENU) {
    const item = group.items.find((i) => i.key === key);
    if (item) return { item, group };
  }
  return null;
}

export function pathOf(lang: Lang, key: string): string {
  return key ? `/${lang}/${key}` : `/${lang}`;
}

/** 주소 해석. 언어가 없거나 틀리면 null */
export function parsePath(pathname: string): { lang: Lang; key: string } | null {
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] !== 'ko' && parts[0] !== 'en') return null;
  return { lang: parts[0], key: parts.slice(1).join('/') };
}

export const SITE_URL: Record<Lang, string> = {
  ko: 'https://hanbitinnotech.com',
  en: 'https://hanbitinnotech.com/en/index.html',
};

const LANG_KEY = 'hb-admin-lang';

export function savedLang(): Lang {
  try {
    return localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'ko';
  } catch {
    return 'ko';
  }
}

export function saveLang(lang: Lang) {
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    // 저장이 막힌 브라우저에서는 기억하지 않는다
  }
}
