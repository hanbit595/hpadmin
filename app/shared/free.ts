// 사업 페이지(자유 페이지): hopage cms/free/<이름>.md · cms/en/free/<이름>.md (국·영 각 21개)
// 머리말: title(목록 표시용), path(기존 주소, 수정 불가), editor_mode(html|visual). 아래는 본문 HTML.
import type { Lang } from './boards';

/** 목록 묶음(표시용). 파일 목록에 없는 이름은 '기타' */
export const FREE_GROUPS: { title: string; names: string[] }[] = [
  { title: '사업분야', names: ['pv', 'bipv', 'building', 'carport', 'housing', 'self_energy', 'epc'] },
  { title: '제품', names: ['structure', 'combiner', 'inverter', 'fire_cert', 'monitoring'] },
  { title: '탄소중립', names: ['re100', 'zeb', 'vnm', 'carbon'] },
  { title: '정부지원', names: ['solar_village', 'finance', 'kpso', 'de_system'] },
  { title: 'ESG', names: ['esg'] },
];

/** 탄소중립 4개: 상단 제목·소개 문구는 틀에 있어 편집 대상 아님 */
export const FRAME_HEAD = ['re100', 'zeb', 'vnm', 'carbon'];

export const FREE_NAME_RE = /^[a-z0-9_]{1,40}$/;

export function freeDir(lang: Lang): string {
  return lang === 'en' ? 'cms/en/free' : 'cms/free';
}

export function groupOf(name: string): string {
  return FREE_GROUPS.find((g) => g.names.includes(name))?.title ?? '기타';
}

// ───── 본문 정리(빌드와 같은 규칙): script·on* 속성·javascript: 주소 제거, iframe 은 YouTube 만 ─────
// 바꿀 것이 없는 태그·HTML 주석(<!--hb-script-1--> 등)은 글자 그대로 둔다.
const YT = /^(https?:)?\/\/(www\.)?(youtube\.com|youtube-nocookie\.com)\//i;
const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'xlink:href', 'data', 'poster', 'background', 'srcset']);
const ATTR_RE = /([\s/]+)([^\s"'>/=]+)(\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g;

function decodeAttr(v: string): string {
  return v
    .replace(/^["']|["']$/g, '')
    .replace(/&#x([0-9a-f]+);?/gi, (_m, h: string) => String.fromCodePoint(parseInt(h, 16) % 0x110000))
    .replace(/&#(\d+);?/g, (_m, d: string) => String.fromCodePoint(Number(d) % 0x110000))
    .replace(/&colon;/gi, ':')
    .replace(/&(tab|newline);/gi, '')
    .replace(/[\u0000- \u007f]+/g, '')
    .toLowerCase();
}

const badUrl = (v: string) => /^(javascript|vbscript|livescript):|^data:(?!image\/(png|jpe?g|gif|webp);)/.test(decodeAttr(v));

function attrValue(attrs: string, name: string): string {
  ATTR_RE.lastIndex = 0;
  for (const m of attrs.matchAll(ATTR_RE)) if (m[2].toLowerCase() === name) return m[4] ? decodeAttr(m[4]) : '';
  return '';
}

/** 태그 하나의 속성 정리. 바꿀 것이 없으면 원문 그대로 */
function cleanTag(tag: string, removed: Set<string>): string {
  const m = /^<([a-zA-Z][\w:-]*)([\s\S]*?)(\/?)>$/.exec(tag);
  if (!m) return tag;
  let changed = false;
  const attrs = m[2].replace(ATTR_RE, (all, _sp: string, name: string, _eq: string, val: string | undefined) => {
    const n = name.toLowerCase();
    if (n.startsWith('on')) {
      removed.add(`${n} 속성`);
      changed = true;
      return '';
    }
    if (val && (URL_ATTRS.has(n) || n === 'style') && (badUrl(val) || (n === 'style' && /expression\(|javascript:/.test(decodeAttr(val))))) {
      removed.add(n === 'style' ? 'style 속 스크립트' : 'javascript: 주소');
      changed = true;
      return '';
    }
    return all;
  });
  return changed ? `<${m[1]}${attrs}${m[3]}>` : tag;
}

function cleanPart(s: string, removed: Set<string>): string {
  let out = s.replace(/<script\b[\s\S]*?<\/script\s*>/gi, () => (removed.add('script'), ''));
  out = out.replace(/<\/?script\b[^>]*>/gi, () => (removed.add('script'), ''));
  // iframe: YouTube 만 남김
  out = out.replace(/<iframe\b([^>]*)>([\s\S]*?<\/iframe\s*>)?/gi, (all, attrs: string) => {
    if (YT.test(attrValue(attrs, 'src'))) return all;
    removed.add('iframe(YouTube 외)');
    return '';
  });
  // 그 밖의 태그 속성(따옴표 안의 > 는 태그 끝이 아님)
  return out.replace(/<[a-zA-Z][\w:-]*(?:"[^"]*"|'[^']*'|[^'">])*>/g, (tag) => cleanTag(tag, removed));
}

export function sanitizeHtml(html: string): { html: string; removed: string[] } {
  const removed = new Set<string>();
  // 슬라이드 위치 표시 <!--hb-script-N--> 만 그대로 두고, 그 밖의 HTML 주석은 지운다(S3).
  // 주석을 그대로 두면 <!--><img onerror=…>--> 처럼 브라우저와 해석이 달라지는 틈으로 위험 코드가 통과할 수 있다.
  // 주석은 화면에 보이지 않으므로 지워도 결과가 같고, "안전하지 않은 코드" 안내에는 넣지 않는다.
  const parts = html.split(/(<!--\s*hb-script-[\w-]+\s*-->)/);
  const out = parts.map((p, i) => (i % 2 ? p : cleanPart(p.replace(/<!--[\s\S]*?(?:-->|$)/g, ''), removed))).join('');
  return { html: out, removed: [...removed] };
}

/** 슬라이드 위치 표시 주석 목록 */
export function scriptMarks(html: string): string[] {
  return [...html.matchAll(/<!--\s*hb-script-[\w-]+\s*-->/g)].map((m) => m[0].replace(/\s+/g, ''));
}

/** 사이트 주소로 쓴 홈페이지 링크·사진을 / 로 시작하는 주소로 */
export function siteRelative(html: string): string {
  return html.replace(/(\s(?:src|href)\s*=\s*["'])https?:\/\/(?:www\.)?hanbitinnotech\.com(\/[^"']*)/gi, '$1$2');
}
