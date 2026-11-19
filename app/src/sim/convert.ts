// 3D 음영분석 HTML(V7 형식) → 홈페이지 공개용 보기 전용본. 브라우저 안에서만 실행한다(원본은 서버·GitHub 로 보내지 않음).
// - 장면 데이터(window.SCENE_DATA): reference_photos 전부, background_variants 의 사진 계열(항공사진·도면 등 래스터)을 지우고
//   기본 "현장 재구성 배경"(cleaned, 벡터)만 남긴다. 바닥 배경(ground_image)이 사진이면 그 배경으로 바꾼다.
// - 화면: 도면 편집·파일 탭, 되돌리기·다시 실행·편집 모델 표시·"편집본 HTML 저장"·평면 편집·녹화용 화면을 숨기고
//   음영 분석 탭(3D 보기·시간대 재생·음영 범례)만 남긴다. iframe·전체 화면 모두에 맞춘 간단한 머리 영역.
// - 홈페이지 빌드 금지어(reference_photos, data:image/jpeg)가 남으면 실패(throw).
import { SIM_BANNED, SIM_MAX } from '../../shared/sim';

export class ConvertError extends Error {}

export interface ConvertResult {
  html: string;
  before: number;
  after: number;
  photos: number; // 지운 현장 사진 수
  backgrounds: string[]; // 지운 배경 이름
  kept: string[]; // 남은 기능
}

const MARK = 'window.SCENE_DATA=';
const RENAMED = 'site_photo_refs'; // 코드 안 reference_photos 이름(빈 목록으로 남김)
const RASTER = /^data:image\/(jpeg|jpg|png|webp|gif|bmp)/i;
const BG_LABEL: Record<string, string> = { enhanced: '첨부 항공사진', drawing: '배치도 원본' };

const VIEWER_CSS = `<style id="sim-viewer-css">
#undo,#redo,#downloadHtml,#dirtyBadge,.tabs,#tab-edit,#tab-files,#viewPlan,#planCanvas,#recordMode,#exitRecord,#evidenceDialog,#formStatus{display:none!important}
#tab-analysis{display:block!important}
header{height:56px!important;min-height:0!important;padding:8px 16px!important}
header .eyebrow{font-size:10px}header h1{font-size:17px!important;margin:0}#projectSummary{margin:0;font-size:12px}
.layout{height:calc(100dvh - 56px)!important}
@media(max-width:780px){header{height:auto!important;flex-direction:row!important;align-items:center!important}header h1{font-size:15px!important}
.layout{height:auto!important}#view{height:70dvh!important;min-height:320px!important}aside{max-height:none!important}}
</style>`;

const VIEWER_JS = `<script id="sim-viewer-js">(function(){
var q=function(s){return document.querySelector(s)};
var t=q('[data-tab="analysis"]');if(t)t.click();
var a=document.getElementById('tab-analysis');if(a)a.hidden=false;
['tab-edit','tab-files'].forEach(function(i){var e=document.getElementById(i);if(e)e.hidden=true});
var v=document.getElementById('view3d');if(v)v.click();
window.addEventListener('keydown',function(e){if((e.ctrlKey||e.metaKey)&&/^[zysZYS]$/.test(e.key)){e.stopImmediatePropagation();e.preventDefault()}},true);
})();</script>`;

/** 장면 데이터 안의 사진(래스터 data URI) 위치 */
function rasterPaths(v: unknown, path: string, out: string[]) {
  if (typeof v === 'string') {
    if (RASTER.test(v)) out.push(path);
  } else if (Array.isArray(v)) v.forEach((x, i) => rasterPaths(x, `${path}[${i}]`, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) rasterPaths(x, path ? `${path}.${k}` : k, out);
  return out;
}

export function convertSimHtml(src: string, before: number): ConvertResult {
  if (!/^\s*<!doctype html/i.test(src)) throw new ConvertError('HTML 파일이 아닙니다.');
  const a = src.indexOf(MARK);
  if (a < 0) throw new ConvertError('3D 음영분석 파일 형식(window.SCENE_DATA)이 아닙니다. V7 형식 HTML 을 골라 주세요.');
  const start = a + MARK.length;
  const end = src.indexOf('</script>', start);
  if (end < 0) throw new ConvertError('장면 데이터의 끝을 찾지 못했습니다.');
  let raw = src.slice(start, end).trim();
  if (raw.endsWith(';')) raw = raw.slice(0, -1);
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new ConvertError('장면 데이터를 읽지 못했습니다(JSON 형식 아님).');
  }

  const photos = Array.isArray(data.reference_photos) ? data.reference_photos.length : 0;
  data.reference_photos = [];

  // 배경: 벡터(현장 재구성) 하나만 남긴다
  const backgrounds: string[] = [];
  const variants = (data.background_variants ?? {}) as Record<string, { data_uri?: string; corners?: unknown }>;
  const keep: Record<string, unknown> = {};
  const pick =
    'cleaned' in variants && !RASTER.test(String(variants.cleaned?.data_uri ?? ''))
      ? 'cleaned'
      : Object.keys(variants).find((k) => !RASTER.test(String(variants[k]?.data_uri ?? '')));
  for (const [k, g] of Object.entries(variants)) {
    if (k === pick) keep[k] = g;
    else backgrounds.push(BG_LABEL[k] ?? k);
  }
  data.background_variants = keep;
  const base = Object.keys(keep)[0];
  const ground = data.ground_image as { data_uri?: string } | undefined;
  if (ground && RASTER.test(String(ground.data_uri ?? ''))) {
    if (!base) throw new ConvertError('바닥 배경이 사진인데 대신 쓸 "현장 재구성 배경"이 없습니다.');
    data.ground_image = JSON.parse(JSON.stringify(keep[base]));
  }
  if (base && data.metadata && typeof data.metadata === 'object') (data.metadata as Record<string, unknown>).background_choice = base;

  const left = rasterPaths(data, '', []);
  if (left.length) throw new ConvertError(`장면 데이터에 사진이 남아 있어 변환을 멈췄습니다: ${left.slice(0, 3).join(', ')}${left.length > 3 ? ` 외 ${left.length - 3}곳` : ''}`);

  const scene = JSON.stringify(data).replace(/<\/(script)/gi, '<\\/$1');
  let html = src.slice(0, start) + scene + ';' + src.slice(end);
  // 바닥 배경 고르기에서 지운 배경 선택지 빼기
  html = html.replace(/<option value="(enhanced|drawing)">[^<]*<\/option>/g, '');
  html = html.split('reference_photos').join(RENAMED);
  html = html.replace(/<\/head>/i, `${VIEWER_CSS}</head>`);
  const bi = html.lastIndexOf('</body>');
  html = bi >= 0 ? html.slice(0, bi) + VIEWER_JS + html.slice(bi) : html + VIEWER_JS;

  const bad = SIM_BANNED.filter((w) => html.includes(w));
  if (bad.length) throw new ConvertError(`변환 후에도 원본 사진 흔적(${bad.join(', ')})이 남아 저장할 수 없습니다.`);
  const after = new Blob([html]).size;
  if (after > SIM_MAX) throw new ConvertError(`변환 후 ${(after / 1048576).toFixed(1)}MB 로 25MB 를 넘습니다.`);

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
  return { html, before, after, photos, backgrounds, kept };
}
