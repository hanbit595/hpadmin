// 3D 음영분석 HTML(V7 형식) → 홈페이지 공개용 보기 전용본 "꾸러미". 브라우저 안에서만 실행한다(원본은 서버·GitHub 로 보내지 않음).
// 이미 변환한 보기 전용본(꾸러미를 푼 HTML)을 다시 넣어도 같은 결과가 나온다.
// 규칙(2026-12-30 변경):
// A. 화면: 왼쪽 정보 패널은 화면에서만 숨기고(요소는 남김) 3D 화면이 가로 전체를 채운다. 상단 제목줄·3D 화면 위 버튼·나침반·시간 재생바·범례는 남긴다.
//    "모듈 음영 색상 표시"는 항상 켬(끌 수 없음), 음영 계산(수목·주변 건물·배열 간)도 켜고, 3D 화면을 띄운 뒤 기본 날짜로 자동 계산한다.
//    편집 기능(도면 편집·파일 탭·되돌리기·편집본 저장·평면 편집·녹화용 화면)은 없는 상태 유지. 화면에 보이는 내용(사진·항공·도면 배경·모듈 배치)은 그대로.
// B. 용량: 1) 화면에서 열 수 없는 자료(파일 탭 안 근거 사진, 도면 편집 탭에서만 고르는 다른 배경, 덮어써져 쓰이지 않는 글꼴) 제거, 코드 압축(terser)
//    2) 사진·배경 WebP(안 되면 JPEG), 긴 변 2048px 이하, 품질 0.8(작아질 때만)
//    3) 3D 형상(SURVEY_MODEL): 좌표 1mm 정수·차분·varint, 삼각형 번호 차분 → 이진 자료, 장면 수치 소수 6자리 반올림(화면 픽셀 차이 없음 확인), 큰 data: 자료는 이진으로 따로
//    4) 첫 화면(제목·진행률)은 로더가 먼저 띄우고 꾸러미를 받아 푼다(shared/simloader.ts)
//    5) 화면 해상도 배율 최대 2(767px 이하 1.5, 원본이 더 낮으면 원본), 그림자 지도는 767px 이하에서만 최대 2048(PC 는 원본 그대로 — 낮추면 그림자 경계가 달라짐)
// 모듈·나무는 원본부터 위치·크기 값으로 저장돼 화면에서 같은 모양을 만들어 쓰므로(인스턴스) 따로 바꾸지 않는다.
import { SIM_MAX } from '../../shared/sim';
import { ASSET_TOKEN, PACK_MAGIC, type PackAsset } from '../../shared/simloader';

export class ConvertError extends Error {}

export interface ConvertStep {
  label: string;
  raw: number; // 압축 전 바이트
  gz: number; // gzip 후 바이트(내려받는 크기)
}

export interface ConvertResult {
  pack: Uint8Array; // 압축 전 꾸러미(올릴 때 gzip)
  title: string; // 첫 화면 제목
  before: number;
  after: number; // 꾸러미 gzip 크기(내려받는 크기)
  steps: ConvertStep[];
  resized: number; // 바꾼 사진 수
  dropped: string[]; // 화면에서 열 수 없어 뺀 자료
  kept: string[]; // 남은 기능
  removed: string[]; // 숨긴 편집 기능
}

/** 사진 data URI → 새 사진(형식·바이트). 바꿀 필요 없으면 null */
export type Recoder = (uri: string, maxSide: number, quality: number) => Promise<{ mime: string; bytes: Uint8Array } | null>;
/** 코드 압축. 실패하면 원문 */
export type Minifier = (code: string) => Promise<string>;

const SCENE = 'window.SCENE_DATA=';
const SURVEY = 'window.SURVEY_MODEL=';
const MAX_SIDE = 2048;
const QUALITY = 0.8;
const ASSET_MIN = 4096; // 이보다 짧은 data: 는 HTML 안에 둔다
const RASTER = /^data:image\/(jpeg|jpg|png|webp)[;,]/i;
const DATA_URI = /data:([a-z0-9.+/-]+);base64,([A-Za-z0-9+/]+={0,2})/gi;

const VIEWER_CSS = `<style id="sim-viewer-css">
#undo,#redo,#downloadHtml,#dirtyBadge,.tabs,#tab-edit,#tab-files,#viewPlan,#planCanvas,#recordMode,#exitRecord,#formStatus{display:none!important}
#tab-analysis{display:block!important}
#app{display:flex;flex-direction:column;height:100vh;height:100dvh}
#app>header{flex:none}
#app>.layout{display:block!important;flex:1 1 auto;min-height:0!important;height:auto!important}
#app>.layout>aside{display:none!important}
#app>.layout>#view{height:100%!important;min-height:0!important;width:100%}
@media(max-height:560px){#app{height:auto}#app>.layout{flex:none}#app>.layout>#view{height:420px!important;min-height:420px!important}}
</style>`;

const VIEWER_JS = `<script id="sim-viewer-js">(function(){
var $=function(i){return document.getElementById(i)};
var t=document.querySelector('[data-tab="analysis"]');if(t)t.click();
var a=$('tab-analysis');if(a)a.hidden=false;
['tab-edit','tab-files'].forEach(function(i){var e=$(i);if(e)e.hidden=true});
var v=$('view3d');if(v)v.click();
window.addEventListener('keydown',function(e){if((e.ctrlKey||e.metaKey)&&/^[zysZYS]$/.test(e.key)){e.stopImmediatePropagation();e.preventDefault()}},true);
var B=window.EDITOR_BRIDGE;
['treesOn','buildingOn','mutualOn'].forEach(function(i){var e=$(i);if(e)e.checked=true});
var dg=$('diagnostic');if(dg){dg.checked=true;dg.disabled=true;dg.addEventListener('change',function(){dg.checked=true})}
function tick(){if(B&&B.tick)B.tick();else{var tm=$('time');if(tm)tm.dispatchEvent(new Event('input'))}}
function start(){window.__hbShown=performance.now();
try{var d=$('date'),tm=$('time');if(B&&B.sunAt&&d&&tm&&!(B.sunAt(d.value,+tm.value).elevation>0)){tm.value=720}}catch(e){}
tick();
setTimeout(function(){var r=$('dailyRun');if(r&&!r.disabled)r.click()},300);
}
requestAnimationFrame(function(){requestAnimationFrame(start)});
})();</script>`;

const DPR_JS = `<script id="sim-viewer-dpr">window.__hbDpr=matchMedia('(max-width:767px)').matches?1.5:2;window.__hbShadow=matchMedia('(max-width:767px)').matches?2048:1e9;</script>`;

// ───────────── 기본 도구(브라우저) ─────────────
function b64ToBytes(b64: string): Uint8Array {
  let bin: string;
  try {
    bin = atob(b64.replace(/\s+/g, ''));
  } catch {
    throw new Error('base64 내용이 올바르지 않습니다');
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** data: URI → Blob. fetch(data:) 는 관리자 화면 CSP(connect-src 'self')에 막히므로 직접 푼다 */
export function dataUriToBlob(uri: string): Blob {
  const comma = uri.indexOf(',');
  if (!uri.startsWith('data:') || comma < 0) throw new Error('data: 형식이 아닙니다');
  const meta = uri.slice(5, comma);
  const body = uri.slice(comma + 1);
  const type = meta.split(';')[0] || 'application/octet-stream';
  if (/;base64$/i.test(meta)) return new Blob([b64ToBytes(body) as BlobPart], { type });
  return new Blob([decodeURIComponent(body)], { type });
}

async function canvasBlob(c: HTMLCanvasElement, type: string, q: number): Promise<Blob | null> {
  return new Promise((ok) => c.toBlob((b) => ok(b), type, q));
}

/** 브라우저 사진 바꾸기: WebP(안 되면 JPEG, PNG 는 그대로), 긴 변 maxSide 이하. 원본보다 작을 때만 */
export const browserRecode: Recoder = async (uri, maxSide, quality) => {
  const blob = dataUriToBlob(uri);
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(blob);
  } catch {
    throw new Error('사진을 열지 못했습니다(손상되었거나 지원하지 않는 형식)');
  }
  const long = Math.max(bmp.width, bmp.height);
  const k = long > maxSide ? maxSide / long : 1;
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  let out = await canvasBlob(c, 'image/webp', quality);
  if (!out || out.type !== 'image/webp') {
    out = blob.type === 'image/png' ? null : await canvasBlob(c, 'image/jpeg', quality);
  }
  if (!out || (out.size >= blob.size && k === 1)) return null;
  if (out.size >= blob.size) return null;
  return { mime: out.type, bytes: new Uint8Array(await out.arrayBuffer()) };
};

/** terser(필요할 때만 불러옴). 주석은 라이선스(/*! …, @license)만 남긴다 */
export const terserMinify: Minifier = async (code) => {
  const { minify } = await import('terser');
  try {
    const r = await minify(code, { ecma: 2020, module: false, toplevel: false, compress: { passes: 1 }, mangle: true, format: { comments: /^!|@license|@preserve/ } });
    return r.code && r.code.length < code.length ? r.code : code;
  } catch {
    return code;
  }
};

export async function gzipBytes(data: Uint8Array | string): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const enc = new TextEncoder();
const utf8 = (s: string) => enc.encode(s);

// ───────────── HTML 조각 다루기 ─────────────
interface Block {
  start: number; // 내용 시작
  end: number; // 내용 끝(</script> 앞)
}

function findScript(html: string, mark: string): Block | null {
  const a = html.indexOf(mark);
  if (a < 0) return null;
  const end = html.indexOf('</script>', a);
  if (end < 0) return null;
  return { start: a + mark.length, end };
}

function jsonOf(html: string, b: Block, what: string): unknown {
  let raw = html.slice(b.start, b.end).trim();
  if (raw.endsWith(';')) raw = raw.slice(0, -1);
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new ConvertError(`[${what} 읽기 단계] JSON 형식이 아닙니다: ${e instanceof Error ? e.message : e}`);
  }
}

const safeJson = (v: unknown) => JSON.stringify(v).replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');

/** 섹션(id) 안에 다른 id 가 들어 있는지 */
function inside(html: string, sectionId: string, id: string): boolean {
  const s = html.indexOf(`id="${sectionId}"`);
  if (s < 0) return false;
  const e = html.indexOf('</section>', s);
  const i = html.indexOf(`id="${id}"`, s);
  return i > s && (e < 0 || i < e);
}

function removeById(html: string, tag: 'style' | 'script', id: string): string {
  const re = new RegExp(`<${tag} id="${id}">[\\s\\S]*?</${tag}>`, 'g');
  return html.replace(re, '');
}

/** 숫자 반올림(0.1 이상은 소수 4자리, 그보다 작으면 유효숫자 4자리) */
function roundNums(v: unknown): unknown {
  if (typeof v === 'number') {
    if (Number.isInteger(v) || !Number.isFinite(v)) return v;
    return Math.abs(v) >= 0.1 ? Number(v.toFixed(6)) : Number(v.toPrecision(6));
  }
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) v[i] = roundNums(v[i]);
    return v;
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    for (const k of Object.keys(o)) o[k] = roundNums(o[k]);
  }
  return v;
}

/** CSS 공백·주석 줄이기(data: 안은 base64 라 * 가 없어 주석으로 오인되지 않음) */
function minifyCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{};])\s*/g, '$1')
    .replace(/;}/g, '}')
    .trim();
}

/** 쓰이지 않는 글꼴: body 에만 지정됐는데 html,body{font-family:…!important} 가 다른 글꼴로 덮어쓰고, 스크립트에서도 안 쓰는 경우 */
function dropUnusedFonts(html: string, scripts: string): { html: string; names: string[] } {
  const names: string[] = [];
  const faces = [...html.matchAll(/@font-face\s*\{[^}]*?font-family:\s*["']?([^;"'}]+)["']?[^}]*\}/g)];
  if (!faces.length) return { html, names };
  const css = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
  const override = /html\s*,\s*body\s*\{[^}]*font-family:([^};]*)!important/.exec(css);
  if (!override) return { html, names };
  for (const f of faces) {
    const fam = f[1].trim();
    if (override[1].includes(fam) || scripts.includes(fam)) continue;
    const noFace = css.replace(/@font-face\s*\{[^}]*\}/g, '');
    const uses = [...noFace.matchAll(/([^{}]*)\{([^}]*)\}/g)].filter((m) => m[2].includes(fam));
    if (uses.every((m) => m[1].trim().replace(/^.*\}/, '').trim() === 'body')) {
      html = html.split(f[0]).join('');
      names.push(fam);
    }
  }
  return { html, names };
}

// ───────────── 이진 자료(varint) ─────────────
class Writer {
  buf = new Uint8Array(1 << 16);
  len = 0;
  private grow(n: number) {
    if (this.len + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.len + n) cap *= 2;
    const b = new Uint8Array(cap);
    b.set(this.buf.subarray(0, this.len));
    this.buf = b;
  }
  vint(v: number) {
    let z = v < 0 ? -2 * v - 1 : 2 * v; // zigzag(큰 수도 정확하게 실수 계산)
    this.grow(8);
    while (z >= 128) {
      this.buf[this.len++] = (z % 128) | 128;
      z = Math.floor(z / 128);
    }
    this.buf[this.len++] = z;
  }
  bytes(b: Uint8Array) {
    this.grow(b.length);
    this.buf.set(b, this.len);
    this.len += b.length;
  }
  out() {
    return this.buf.slice(0, this.len);
  }
}

/** Float32 좌표(c 성분) → 성분별 1/s 단위 정수 차분 varint */
function encodePlanar(f: Float32Array, c: number, s: number): Uint8Array {
  const w = new Writer();
  const N = f.length / c;
  for (let k = 0; k < c; k++) {
    let prev = 0;
    for (let i = 0; i < N; i++) {
      const q = Math.round(f[i * c + k] * s);
      w.vint(q - prev);
      prev = q;
    }
  }
  return w.out();
}

/** 삼각형 번호: 감는 방향은 그대로 두고 가장 작은 번호가 앞에 오게 돌린 뒤, 첫 번호 차분 + 나머지는 첫 번호와의 차 */
function encodeTris(ix: Uint32Array): Uint8Array {
  const w = new Writer();
  let pa = 0;
  for (let t = 0; t < ix.length; t += 3) {
    let a = ix[t],
      b = ix[t + 1],
      c = ix[t + 2];
    if (b < a && b <= c) [a, b, c] = [b, c, a];
    else if (c < a && c < b) [a, b, c] = [c, a, b];
    w.vint(a - pa);
    w.vint(b - a);
    w.vint(c - a);
    pa = a;
  }
  return w.out();
}

// ───────────── 변환 ─────────────
export interface ConvertOptions {
  recode?: Recoder;
  minify?: Minifier;
  measure?: boolean; // 단계마다 gzip 크기 재기(기본 true)
}

export async function convertSimHtml(src: string, before: number, opt: ConvertOptions = {}): Promise<ConvertResult> {
  try {
    return await convertInner(src, before, opt.recode ?? browserRecode, opt.minify ?? terserMinify, opt.measure !== false);
  } catch (e) {
    if (e instanceof ConvertError) throw e;
    const why = e instanceof Error && e.message ? `${e.name}: ${e.message}` : String(e);
    throw new ConvertError(`[변환 단계] 예상하지 못한 오류로 변환하지 못했습니다: ${why}`);
  }
}

async function convertInner(src: string, before: number, recode: Recoder, minify: Minifier, measure: boolean): Promise<ConvertResult> {
  if (!/^\s*<!doctype html/i.test(src)) throw new ConvertError('[파일 형식 확인 단계] HTML 파일이 아닙니다(<!doctype html> 로 시작하지 않음).');
  if (!src.includes(SCENE)) throw new ConvertError('[파일 형식 확인 단계] 3D 음영분석 파일 형식(window.SCENE_DATA)이 아닙니다. V7 형식 HTML 을 골라 주세요.');
  if (!findScript(src, SCENE)) throw new ConvertError('[파일 형식 확인 단계] 장면 데이터의 끝을 찾지 못했습니다.');
  if (!src.includes('id="tab-analysis"')) throw new ConvertError('[파일 형식 확인 단계] 음영 분석 화면(tab-analysis)이 없는 파일입니다. V7 형식 HTML 을 골라 주세요.');

  const steps: ConvertStep[] = [];
  const mark = async (label: string, data: string | Uint8Array) => {
    const raw = typeof data === 'string' ? utf8(data).length : data.length;
    steps.push({ label, raw, gz: measure ? (await gzipBytes(data)).length : 0 });
  };
  await mark('원본', src);
  const title = (/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(src)?.[1] ?? /<title>([\s\S]*?)<\/title>/i.exec(src)?.[1] ?? '').replace(/<[^>]*>/g, '').trim();

  // ── A. 보기 전용 화면(이전 변환 흔적은 지우고 새로 넣음) + B5 해상도·그림자
  let html = src;
  for (const [tag, id] of [
    ['style', 'sim-viewer-css'],
    ['script', 'sim-viewer-js'],
    ['script', 'sim-viewer-dpr'],
  ] as const)
    html = removeById(html, tag, id);
  html = html.replace(/<\/head>/i, `${VIEWER_CSS}${DPR_JS}</head>`);
  const bi = html.lastIndexOf('</body>');
  html = bi >= 0 ? html.slice(0, bi) + VIEWER_JS + html.slice(bi) : html + VIEWER_JS;
  html = html
    .replace(/setPixelRatio\(Math\.min\((?:window\.)?devicePixelRatio,\s*([\d.]+)\)\)/g, 'setPixelRatio(Math.min(devicePixelRatio,$1,window.__hbDpr||2))')
    .replace(/setPixelRatio\((?:window\.)?devicePixelRatio\)/g, 'setPixelRatio(Math.min(devicePixelRatio,window.__hbDpr||2))')
    .replace(/shadow\.mapSize\.set\((\d+),\s*(\d+)\)/g, (m, a, b) => (+a > 2048 || +b > 2048 ? `shadow.mapSize.set(Math.min(${a},window.__hbShadow||${a}),Math.min(${b},window.__hbShadow||${b}))` : m));

  // ── B1. 화면에서 열 수 없는 자료 빼기 + 장면 수치 반올림 + 코드·CSS 압축
  const dropped: string[] = [];
  const sb = findScript(html, SCENE)!;
  const scene = jsonOf(html, sb, '장면 데이터') as Record<string, unknown>;
  if (Array.isArray(scene.reference_photos) && scene.reference_photos.length && inside(html, 'tab-files', 'evidenceOpen')) {
    dropped.push(`근거 사진 ${scene.reference_photos.length}장(파일 탭 안에서만 열림)`);
    scene.reference_photos = [];
  }
  const bv = scene.background_variants as Record<string, { data_uri?: string }> | undefined;
  const gi = (scene.ground_image as { data_uri?: string } | undefined)?.data_uri;
  if (bv && typeof bv === 'object' && (!html.includes('id="siteBackground"') || inside(html, 'tab-edit', 'siteBackground'))) {
    for (const k of Object.keys(bv)) {
      if (bv[k]?.data_uri && bv[k].data_uri !== gi) {
        delete bv[k];
        dropped.push(`다른 바닥 배경 '${k}'(도면 편집 탭에서만 고름)`);
      }
    }
  }
  roundNums(scene);
  html = html.slice(0, sb.start) + safeJson(scene) + ';' + html.slice(sb.end);

  const codeRe = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/g;
  const parts: string[] = [];
  let last = 0;
  let allJs = '';
  for (const m of html.matchAll(codeRe)) {
    const body = m[2];
    const isData = /^\s*window\.(SCENE_DATA|SURVEY_MODEL)=/.test(body) || /src=/.test(m[1] ?? '');
    parts.push(html.slice(last, m.index!));
    if (isData || body.length < 200) parts.push(m[0]);
    else {
      allJs += body;
      const mini = await minify(body);
      parts.push(`<script${m[1] ?? ''}>${mini.replace(/<\/script/gi, '<\\/script')}</script>`);
    }
    last = m.index! + m[0].length;
  }
  parts.push(html.slice(last));
  html = parts.join('');
  const fonts = dropUnusedFonts(html, allJs);
  html = fonts.html;
  for (const f of fonts.names) dropped.push(`쓰이지 않는 글꼴 ${f}(다른 글꼴로 덮어써짐)`);
  html = html.replace(/<style([^>]*)>([\s\S]*?)<\/style>/g, (_, a, css) => `<style${a}>${minifyCss(css)}</style>`);
  await mark('1. 안 쓰는 자료·코드 제거, 코드 압축', html);

  // ── B2. 사진·배경 WebP
  let resized = 0;
  const memo = new Map<string, string>();
  const uris = new Set<string>();
  for (const m of html.matchAll(DATA_URI)) if (RASTER.test(m[0]) && m[0].length >= ASSET_MIN) uris.add(m[0]);
  let no = 0;
  for (const uri of uris) {
    no++;
    const kind = (RASTER.exec(uri)?.[1] ?? '').toUpperCase();
    let r: Awaited<ReturnType<Recoder>>;
    try {
      r = await recode(uri, MAX_SIDE, QUALITY);
    } catch (e) {
      throw new ConvertError(`[사진 바꾸기 단계] ${no}번째 사진(${kind}, 약 ${Math.round((uri.length * 3) / 4 / 1024)}KB)을 바꾸지 못했습니다: ${e instanceof Error ? e.message : e}`);
    }
    if (r) {
      let s = '';
      for (let i = 0; i < r.bytes.length; i += 0x8000) s += String.fromCharCode(...r.bytes.subarray(i, i + 0x8000));
      memo.set(uri, `data:${r.mime};base64,${btoa(s)}`);
      resized++;
    }
  }
  if (memo.size) html = html.replace(DATA_URI, (m) => memo.get(m) ?? m);
  await mark('2. 사진·배경 WebP(긴 변 2048px, 품질 0.8)', html);

  // ── B3. 3D 형상·큰 자료 → 이진 자료(꾸러미)
  if (html.includes('@@HBA:')) throw new ConvertError('[이진 자료 단계] 파일 안에 예약된 표시(@@HBA:)가 있어 변환할 수 없습니다.');
  const assets: { a: PackAsset; bytes: Uint8Array }[] = [];
  const ids = new Map<string, number>();
  const add = (key: string | null, a: Omit<PackAsset, 'o' | 'n'>, bytes: Uint8Array) => {
    if (key && ids.has(key)) return ids.get(key)!;
    const i = assets.length;
    assets.push({ a: { ...a, o: 0, n: bytes.length }, bytes });
    if (key) ids.set(key, i);
    return i;
  };
  const vb = findScript(html, SURVEY);
  if (vb) {
    const sv = jsonOf(html, vb, '3D 형상');
    if (sv && typeof sv === 'object') {
      const o = sv as Record<string, unknown>;
      for (const k of Object.keys(o)) {
        const v = o[k];
        if (typeof v !== 'string' || v.length < ASSET_MIN || !/^[A-Za-z0-9+/]+={0,2}$/.test(v)) continue;
        const bytes = b64ToBytes(v);
        let i: number;
        if (k === 'position' && bytes.length % 12 === 0) {
          const f = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
          i = add(null, { k: 'f', c: 3, e: f.length, s: 1000 }, encodePlanar(f, 3, 1000));
        } else if (k === 'index' && bytes.length % 12 === 0) {
          const ix = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
          i = add(null, { k: 't', e: ix.length }, encodeTris(ix));
        } else i = add(null, { k: 'b' }, bytes);
        o[k] = ASSET_TOKEN(i);
      }
      html = html.slice(0, vb.start) + safeJson(o) + ';' + html.slice(vb.end);
    }
  }
  html = html.replace(DATA_URI, (m, mime: string, b64: string) => {
    if (m.length < ASSET_MIN) return m;
    return ASSET_TOKEN(add(m, { k: 'u', m: mime }, b64ToBytes(b64)));
  });
  const body = utf8(html);
  let off = body.length;
  for (const x of assets) {
    x.a.o = off;
    off += x.bytes.length;
  }
  const head = utf8(JSON.stringify({ h: [0, body.length], a: assets.map((x) => x.a) }));
  const pack = new Uint8Array(8 + head.length + off);
  pack.set(PACK_MAGIC, 0);
  new DataView(pack.buffer).setUint32(4, head.length, true);
  pack.set(head, 8);
  pack.set(body, 8 + head.length);
  for (const x of assets) pack.set(x.bytes, 8 + head.length + x.a.o);
  await mark('3. 3D 형상·사진 이진 자료(꾸러미)', pack);

  const gz = (await gzipBytes(pack)).length;
  if (pack.length > SIM_MAX || gz > SIM_MAX) throw new ConvertError(`[크기 확인 단계] 변환 후 ${(gz / 1048576).toFixed(1)}MB 로 25MB 를 넘습니다.`);

  const has = (s: string) => src.includes(s);
  const kept = [
    has('id="view3d"') && '3D 보기(회전·확대·이동)',
    has('id="play"') && '시간대 재생',
    has('id="time"') && '시각 막대(모듈 음영 색이 시간에 맞게 바뀜)',
    has('class="legend"') && '음영 범례',
    has('id="fitView"') && '전체 보기·위에서·원근 시점',
    has('id="diagnostic"') && '모듈 음영 색상 표시(항상 켬)',
    has('id="dailyRun"') && '선택 날짜 음영 계산(열 때 자동)',
  ].filter(Boolean) as string[];
  const removed = [
    '왼쪽 정보 패널(화면에서만 숨김)',
    has('id="tab-edit"') && '도면 편집',
    has('id="tab-files"') && '파일(불러오기·내보내기)',
    has('id="downloadHtml"') && '편집본 HTML 저장',
    has('id="undo"') && '되돌리기·다시 실행',
    has('id="viewPlan"') && '평면 편집',
    has('id="recordMode"') && '녹화용 화면',
  ].filter(Boolean) as string[];
  return { pack, title, before, after: gz, steps, resized, dropped, kept, removed };
}
