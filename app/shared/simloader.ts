// 시뮬레이션 3D 파일 저장 형식(2026-12-08, 무료 요금제 503 대책): 보기 전용본을 브라우저에서 gzip 압축 → 조각으로 나눠 올림.
// 홈페이지에는 uploads/sim/<slug>.html = 작은 로더, uploads/sim/<slug>/000.bin … = 압축 조각.
// 로더가 조각을 받아 이어 붙이고 압축을 풀어(DecompressionStream) 같은 문서에 그대로 쓴다(화면·동작은 원본과 같음).
// 규칙 출처를 hopage build/cms_sim.py(check_sim_files)·security_check.py(harden_sim)와 맞춘다.

/** 압축본 조각 1개 크기(바이트). base64 로 보내도 요청 본문이 1MB 이하 */
export const PART_BYTES = 750 * 1024;
/** 조각 최대 개수(25MB / 750KB 보다 넉넉히) */
export const MAX_PARTS = 40;
/** 로더 표시(빌드가 이 표시로 로더를 알아보고 조각 검사·CSP 를 정한다) */
export const LOADER_MARK = 'data-hb-sim-loader';

export function partsDir(slug: string): string {
  return `uploads/sim/${slug}`;
}

export function partName(i: number): string {
  return `${String(i).padStart(3, '0')}.bin`;
}

export function partPath(slug: string, i: number): string {
  return `${partsDir(slug)}/${partName(i)}`;
}

/** 로더 HTML. parts = 조각 수, v = 버전(캐시 무효화), size = 압축본 합계, raw = 원본(보기 전용본) 크기 */
export function loaderHtml(parts: number, v: string, size: number, raw: number): string {
  const js = `(function(){
var s=document.currentScript,n=+s.getAttribute('data-parts'),v=s.getAttribute('data-v'),m=document.getElementById('hb-sim-msg');
var base=location.href.split(/[?#]/)[0].replace(/\\.html?$/i,'')+'/';
function fail(t){m.textContent=t}
if(!('DecompressionStream' in window)){fail('이 브라우저에서는 3D 화면을 열 수 없습니다. 최신 브라우저로 열어 주세요. / Please open this page in a recent browser.');return}
function get(i,t){return fetch(base+('00'+i).slice(-3)+'.bin?v='+v).then(function(r){if(!r.ok)throw new Error('HTTP '+r.status);return r.arrayBuffer()}).catch(function(e){if(t<2)return get(i,t+1);throw e})}
var jobs=[];for(var i=0;i<n;i++)jobs.push(get(i,0));
Promise.all(jobs).then(function(b){return new Response(new Blob(b).stream().pipeThrough(new DecompressionStream('gzip'))).text()})
.then(function(h){document.open();document.write(h);document.close()})
.catch(function(e){fail('3D 화면을 불러오지 못했습니다. 새로 고침해 주세요. / Failed to load the 3D view. ('+(e&&e.message||e)+')')});
})();`;
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>3D</title></head>
<body style="margin:0;background:#16324a;color:#fff;font:15px/1.6 sans-serif">
<p id="hb-sim-msg" style="margin:0;padding:24px">3D 화면을 불러오는 중… / Loading 3D…</p>
<script ${LOADER_MARK} data-parts="${parts}" data-v="${v}" data-size="${size}" data-raw="${raw}">${js}</script>
</body></html>
`;
}
