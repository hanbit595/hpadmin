// 3D 음영분석 HTML(V7 형식) → 홈페이지 공개용 보기 전용본. 브라우저 안에서만 실행한다(원본은 서버·GitHub 로 보내지 않음).
// 규칙(2026-12-08 변경):
// - 화면에 보이는 내용은 그대로 둔다. 장면 데이터(window.SCENE_DATA)의 현장 사진·항공사진·도면 배경·3D 형상을 지우지 않는다.
// - 편집 기능만 숨긴다: 도면 편집·파일 탭(파일 불러오기·JSON/GLB/PNG/SVG 내보내기), 되돌리기·다시 실행·편집 모델 표시·"편집본 HTML 저장",
//   평면 편집, 녹화용 화면. 음영 분석 탭(3D 보기·회전·확대·시간대 재생·날짜·음영 범례·화면 표시)은 남긴다.
// - 우클릭·저장 방지 같은 장치는 넣지 않는다.
// - 변환본이 10MB 를 넘으면 장면 데이터 안 사진만 긴 변 1920px 로 줄인다(위치·축척 값은 그대로라 화면 모양 유지).
import { SIM_MAX } from '../../shared/sim';

export class ConvertError extends Error {}

export interface ConvertResult {
  html: string;
  before: number;
  after: number;
  resized: number; // 줄인 사진 수
  kept: string[]; // 남은 기능
  removed: string[]; // 숨긴 편집 기능
}

/** 사진 data URI 를 긴 변 max px 로 줄인 data URI(줄일 필요 없으면 null) */
export type Resizer = (uri: string, max: number) => Promise<string | null>;

const MARK = 'window.SCENE_DATA=';
const SHRINK_OVER = 10 * 1024 * 1024;
const MAX_SIDE = 1920;
const RASTER = /^data:image\/(jpeg|jpg|png|webp)[;,]/i;

const VIEWER_CSS = `<style id="sim-viewer-css">
#undo,#redo,#downloadHtml,#dirtyBadge,.tabs,#tab-edit,#tab-files,#viewPlan,#planCanvas,#recordMode,#exitRecord,#formStatus{display:none!important}
#tab-analysis{display:block!important}
</style>`;

const VIEWER_JS = `<script id="sim-viewer-js">(function(){
var t=document.querySelector('[data-tab="analysis"]');if(t)t.click();
var a=document.getElementById('tab-analysis');if(a)a.hidden=false;
['tab-edit','tab-files'].forEach(function(i){var e=document.getElementById(i);if(e)e.hidden=true});
var v=document.getElementById('view3d');if(v)v.click();
window.addEventListener('keydown',function(e){if((e.ctrlKey||e.metaKey)&&/^[zysZYS]$/.test(e.key)){e.stopImmediatePropagation();e.preventDefault()}},true);
})();</script>`;

/** data: URI → Blob. fetch(data:) 는 관리자 화면 CSP(connect-src 'self')에 막히므로 직접 푼다 */
export function dataUriToBlob(uri: string): Blob {
  const comma = uri.indexOf(',');
  if (!uri.startsWith('data:') || comma < 0) throw new Error('data: 형식이 아닙니다');
  const meta = uri.slice(5, comma);
  const body = uri.slice(comma + 1);
  const type = meta.split(';')[0] || 'application/octet-stream';
  if (/;base64$/i.test(meta)) {
    let bin: string;
    try {
      bin = atob(body.replace(/\s+/g, ''));
    } catch {
      throw new Error('base64 내용이 올바르지 않습니다');
    }
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type });
  }
  return new Blob([decodeURIComponent(body)], { type });
}

/** 브라우저 기본 사진 줄이기: 같은 형식(PNG 는 PNG, 나머지 JPEG 품질 0.85) */
export const browserResize: Resizer = async (uri, max) => {
  const blob = dataUriToBlob(uri);
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(blob);
  } catch {
    throw new Error('사진을 열지 못했습니다(손상되었거나 지원하지 않는 형식)');
  }
  const long = Math.max(bmp.width, bmp.height);
  if (long <= max) {
    bmp.close();
    return null;
  }
  const k = max / long;
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const png = /^data:image\/png/i.test(uri);
  return c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.85);
};

/** 장면 데이터 안 사진 문자열을 바꾼다(같은 사진은 한 번만 줄임) */
async function shrinkPhotos(v: unknown, resize: Resizer, memo: Map<string, string | null>): Promise<unknown> {
  if (typeof v === 'string') {
    if (!RASTER.test(v)) return v;
    if (!memo.has(v)) {
      const no = memo.size + 1;
      const kind = (RASTER.exec(v)?.[1] ?? '').toUpperCase();
      const kb = Math.round((v.length * 3) / 4 / 1024);
      try {
        memo.set(v, await resize(v, MAX_SIDE));
      } catch (e) {
        const why = e instanceof Error && e.message ? e.message : String(e);
        throw new ConvertError(`[사진 줄이기 단계] ${no}번째 사진(${kind}, 약 ${kb}KB)을 줄이지 못했습니다: ${why}`);
      }
    }
    return memo.get(v) ?? v;
  }
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) v[i] = await shrinkPhotos(v[i], resize, memo);
    return v;
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    for (const k of Object.keys(o)) o[k] = await shrinkPhotos(o[k], resize, memo);
  }
  return v;
}

export async function convertSimHtml(src: string, before: number, resize: Resizer = browserResize): Promise<ConvertResult> {
  try {
    return await convertInner(src, before, resize);
  } catch (e) {
    if (e instanceof ConvertError) throw e;
    const why = e instanceof Error && e.message ? `${e.name}: ${e.message}` : String(e);
    throw new ConvertError(`[변환 단계] 예상하지 못한 오류로 변환하지 못했습니다: ${why}`);
  }
}

async function convertInner(src: string, before: number, resize: Resizer): Promise<ConvertResult> {
  if (!/^\s*<!doctype html/i.test(src)) throw new ConvertError('[파일 형식 확인 단계] HTML 파일이 아닙니다(<!doctype html> 로 시작하지 않음).');
  const a = src.indexOf(MARK);
  if (a < 0) throw new ConvertError('[파일 형식 확인 단계] 3D 음영분석 파일 형식(window.SCENE_DATA)이 아닙니다. V7 형식 HTML 을 골라 주세요.');
  const start = a + MARK.length;
  const end = src.indexOf('</script>', start);
  if (end < 0) throw new ConvertError('[파일 형식 확인 단계] 장면 데이터의 끝을 찾지 못했습니다.');
  if (!src.includes('id="tab-analysis"')) throw new ConvertError('[파일 형식 확인 단계] 음영 분석 화면(tab-analysis)이 없는 파일입니다. V7 형식 HTML 을 골라 주세요.');

  let html = src.replace(/<\/head>/i, `${VIEWER_CSS}</head>`);
  const bi = html.lastIndexOf('</body>');
  html = bi >= 0 ? html.slice(0, bi) + VIEWER_JS + html.slice(bi) : html + VIEWER_JS;

  // 10MB 초과면 장면 데이터 안 사진만 줄인다
  let resized = 0;
  if (new Blob([html]).size > SHRINK_OVER) {
    let raw = src.slice(start, end).trim();
    if (raw.endsWith(';')) raw = raw.slice(0, -1);
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch (e) {
      throw new ConvertError(`[장면 데이터 읽기 단계] 장면 데이터를 읽지 못했습니다(JSON 형식 아님: ${e instanceof Error ? e.message : e}).`);
    }
    const memo = new Map<string, string | null>();
    data = await shrinkPhotos(data, resize, memo);
    resized = [...memo.values()].filter(Boolean).length;
    if (resized) {
      const scene = JSON.stringify(data).replace(/<\/(script)/gi, '<\\/$1');
      const s2 = html.indexOf(MARK) + MARK.length;
      const e2 = html.indexOf('</script>', s2);
      html = html.slice(0, s2) + scene + ';' + html.slice(e2);
    }
  }

  const after = new Blob([html]).size;
  if (after > SIM_MAX) throw new ConvertError(`[크기 확인 단계] 변환 후 ${(after / 1048576).toFixed(1)}MB 로 25MB 를 넘습니다.`);

  const has = (s: string) => html.includes(s);
  const kept = [
    has('id="view3d"') && '3D 보기(회전·확대·이동)',
    has('id="play"') && '시간대 재생(시작·종료·재생 길이)',
    has('id="time"') && '시각 막대',
    has('id="date"') && '월별 대표일 선택',
    has('id="dailyRun"') && '선택 날짜 음영 계산',
    has('class="legend"') && '음영 범례',
    has('id="fitView"') && '전체 보기·위에서·원근 시점',
    has('id="showCrowns"') && '화면 표시(수목·모듈·구조물·배경·주차선)',
  ].filter(Boolean) as string[];
  const removed = [
    has('id="tab-edit"') && '도면 편집(수정·추가·삭제·배경 불러오기)',
    has('id="tab-files"') && '파일(불러오기·JSON·GLB·PNG·SVG 내보내기)',
    has('id="downloadHtml"') && '편집본 HTML 저장',
    has('id="undo"') && '되돌리기·다시 실행',
    has('id="viewPlan"') && '평면 편집',
    has('id="recordMode"') && '녹화용 화면',
  ].filter(Boolean) as string[];
  return { html, before, after, resized, kept, removed };
}
