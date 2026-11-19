// 왼쪽 메뉴 = 홈페이지 menu.yml(국문 cms/settings, 영문 cms/en/settings)의 대·소분류·순서.
// 소분류 link → 관리자 편집 화면 키. 서버(/api/nav)와 시험이 같이 쓴다.
import { parse } from 'yaml';

export type NavKind = 'board' | 'company' | 'free' | 'sim' | 'faq' | 'inquiry' | 'external' | 'unknown';

export interface NavItem {
  label: string;
  link: string;
  kind: NavKind;
  /** 관리자 화면 키(/{lang}/{to}). external·unknown 은 없음 */
  to?: string;
  /** visible: false 이거나 공개 스위치가 꺼짐 */
  hidden: boolean;
}

export interface NavGroup {
  label: string;
  index: number; // menu.yml 안 순서(새 페이지 만들기의 대메뉴 선택값)
  hidden: boolean;
  items: NavItem[];
}

/** 홈페이지 공개 스위치: faq.yml public, site.yml inquiry_public·simulation_public (true 일 때만 공개) */
export interface NavFlags {
  faq: boolean;
  inquiry: boolean;
  sim: boolean;
}

const COMPANY = ['hanbit', 'history', 'cert', 'location'];
const BOARD_RE = /^\/(?:en\/)?board\/(notice|media|library)\/(?:index\.html)?$/;
const PAGE_RE = /^\/(?:en\/)?page\/([a-z0-9_]+)\.html$/;

const norm = (l: unknown) =>
  String(l ?? '')
    .trim()
    .replace(/^https?:\/\/(www\.)?hanbitinnotech\.com(?=\/)/i, '')
    .split(/[?#]/)[0];

/** link 하나 → 편집 화면. freeNames = cms/(en/)free 의 페이지 이름 */
export function resolveLink(link: unknown, freeNames: Set<string>): Pick<NavItem, 'kind' | 'to'> {
  const raw = String(link ?? '').trim();
  if (/^https?:\/\//i.test(raw) && !/^https?:\/\/(www\.)?hanbitinnotech\.com\//i.test(raw)) return { kind: 'external' };
  const p = norm(raw);
  const b = BOARD_RE.exec(p);
  if (b) return { kind: 'board', to: b[1] };
  const m = PAGE_RE.exec(p);
  if (!m) return { kind: 'unknown' };
  const name = m[1];
  if (COMPANY.includes(name)) return { kind: 'company', to: name };
  if (name === 'faq') return { kind: 'faq', to: 'faq' };
  if (name === 'inquiry') return { kind: 'inquiry', to: 'inquiries' };
  if (name === 'simulation') return { kind: 'sim', to: 'sim' };
  if (freeNames.has(name)) return { kind: 'free', to: `free/${name}` };
  return { kind: 'unknown' };
}

type RawItem = { label?: unknown; link?: unknown; visible?: unknown };
type RawMenu = { menu?: (RawItem & { items?: RawItem[] })[] };

export function buildNav(menuText: string, freeNames: Set<string>, flags: NavFlags): NavGroup[] {
  const data = (parse(menuText) ?? {}) as RawMenu;
  return (data.menu ?? []).map((g, index) => ({
    label: String(g.label ?? '').trim(),
    index,
    hidden: g.visible === false,
    items: (g.items ?? []).map((it) => {
      const r = resolveLink(it.link, freeNames);
      const off = (r.kind === 'faq' && !flags.faq) || (r.kind === 'inquiry' && !flags.inquiry) || (r.kind === 'sim' && !flags.sim);
      return { label: String(it.label ?? '').trim(), link: String(it.link ?? '').trim(), ...r, hidden: it.visible === false || off };
    }),
  }));
}
