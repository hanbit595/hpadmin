// 시뮬레이션 3D 파일 저장 형식.
// (2026-12-08, 무료 요금제 503 대책) 보기 전용본을 브라우저에서 gzip 압축 → 조각으로 나눠 올림.
// 홈페이지에는 uploads/sim/<slug>.html = 작은 로더, uploads/sim/<slug>/000.bin … = 압축 조각.
// (2026-12-30, 용량 줄이기·빨리 켜기) 압축 내용은 "꾸러미(pack)": 화면 HTML + 큰 자료(사진 WebP·3D 형상 이진 자료)를 따로 담는다.
//   로더가 제목·진행률 첫 화면을 먼저 띄우고, 조각을 받아 풀고, 자료를 원래 모양(data: 주소·base64)으로 되돌려 같은 문서에 쓴다.
//   이전 형식(압축 내용이 HTML 그대로)도 그대로 연다.
// 규칙 출처를 hopage build/cms_sim.py(check_sim_files)·security_check.py(harden_sim)와 맞춘다.

/** 압축본 조각 1개 크기(바이트). base64 로 보내도 요청 본문이 1MB 이하 */
export const PART_BYTES = 750 * 1024;
/** 조각 최대 개수(25MB / 750KB 보다 넉넉히) */
export const MAX_PARTS = 40;
/** 로더 표시(빌드가 이 표시로 로더를 알아보고 조각 검사·CSP 를 정한다) */
export const LOADER_MARK = 'data-hb-sim-loader';

/** 꾸러미 머리 표시 "HBP1" */
export const PACK_MAGIC = [0x48, 0x42, 0x50, 0x31];
/** 꾸러미 안 HTML 에서 자료 자리 표시: @@HBA:<번호>@@ */
export const ASSET_TOKEN = (i: number) => `@@HBA:${i}@@`;

/** 꾸러미 자료 1개. o·n = 본문 안 위치·길이(바이트)
 * u: data: 주소(m = 형식), b: base64 문자(형식 없이), f: Float32 배열(c 성분 평면 나눔·정수 차분·varint, 값 = 정수/s, e = 값 개수),
 * t: 삼각형 번호 Uint32 배열(첫 번호 차분 + 나머지 둘은 첫 번호와의 차, varint, e = 번호 개수) */
export interface PackAsset {
  k: 'u' | 'b' | 'f' | 't';
  o: number;
  n: number;
  m?: string;
  c?: number;
  e?: number;
  s?: number;
}

export function partsDir(slug: string): string {
  return `uploads/sim/${slug}`;
}

export function partName(i: number): string {
  return `${String(i).padStart(3, '0')}.bin`;
}

export function partPath(slug: string, i: number): string {
  return `${partsDir(slug)}/${partName(i)}`;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** 로더 제목: 태그·제어문자를 빼고 120자까지 */
export function cleanTitle(t: unknown): string {
  return String(t ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

/** 로더 스크립트. window.__hbSimGz(관리자 미리보기)가 있으면 조각을 받지 않고 그 압축본을 쓴다 */
export const LOADER_JS = `(function(){
var s=document.currentScript,n=+s.getAttribute('data-parts'),v=s.getAttribute('data-v'),size=+s.getAttribute('data-size')||0;
var m=document.getElementById('hb-sim-msg'),bar=document.getElementById('hb-sim-bar'),got=0;
var base=location.href.split(/[?#]/)[0].replace(/\\.html?$/i,'')+'/';
function fail(t){m.textContent=t;m.style.color='#ffd4d4';bar.parentNode.style.display='none'}
function show(){if(size){var p=Math.min(99,Math.floor(got*100/size));bar.style.width=p+'%';m.textContent='3D 화면을 불러오는 중… '+p+'% / Loading 3D…'}}
if(!('DecompressionStream' in window)){fail('이 브라우저에서는 3D 화면을 열 수 없습니다. 최신 브라우저로 열어 주세요. / Please open this page in a recent browser.');return}
function get(i,t){var seen=0;return fetch(base+('00'+i).slice(-3)+'.bin?v='+v).then(function(r){if(!r.ok)throw new Error('HTTP '+r.status);
if(!r.body||!r.body.getReader)return r.arrayBuffer().then(function(b){got+=b.byteLength;show();return b});
var rd=r.body.getReader(),ch=[];return (function pump(){return rd.read().then(function(x){if(x.done)return new Blob(ch);ch.push(x.value);seen+=x.value.length;got+=x.value.length;show();return pump()})})()
}).catch(function(e){got-=seen;if(t<2)return get(i,t+1);throw e})}
function b64(d,mime,uri){return new Promise(function(ok,no){var r=new FileReader();r.onload=function(){var x=r.result;ok(uri?x:x.slice(x.indexOf(',')+1))};r.onerror=function(){no(r.error)};r.readAsDataURL(new Blob([d],{type:mime||'application/octet-stream'}))})}
function vi(d,st){var v=0,mul=1,b;do{b=d[st.p++];v+=(b&127)*mul;mul*=128}while(b&128);return v%2?-(v+1)/2:v/2}
function planar(d,c,e,sc){var f=new Float32Array(e),N=e/c,st={p:0};for(var k=0;k<c;k++){var pr=0;for(var i=0;i<N;i++){pr+=vi(d,st);f[i*c+k]=pr/sc}}return f}
function tris(d,e){var o=new Uint32Array(e),st={p:0},a=0;for(var t=0;t<e;t+=3){a+=vi(d,st);o[t]=a;o[t+1]=a+vi(d,st);o[t+2]=a+vi(d,st)}return o}
function unpack(buf){var u=new Uint8Array(buf),td=new TextDecoder();
if(!(u[0]===72&&u[1]===66&&u[2]===80&&u[3]===49))return td.decode(u);
var hl=new DataView(buf).getUint32(4,true),H=JSON.parse(td.decode(u.subarray(8,8+hl))),B=8+hl;
var html=td.decode(u.subarray(B+H.h[0],B+H.h[0]+H.h[1]));
bar.style.width='100%';m.textContent='3D 화면을 준비하는 중… / Preparing 3D…';
return Promise.all(H.a.map(function(a){var d=u.subarray(B+a.o,B+a.o+a.n);
if(a.k==='u')return b64(d,a.m,true);if(a.k==='f')return b64(new Uint8Array(planar(d,a.c,a.e,a.s).buffer));
if(a.k==='t')return b64(new Uint8Array(tris(d,a.e).buffer));return b64(d)}))
.then(function(val){return html.replace(/@@HBA:(\\d+)@@/g,function(_,i){return val[+i]})})}
var pre=window.__hbSimGz,jobs=[];if(!pre)for(var i=0;i<n;i++)jobs.push(get(i,0));
(pre?Promise.resolve([pre]):Promise.all(jobs)).then(function(b){return new Response(new Blob(b).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()})
.then(unpack).then(function(h){setTimeout(function(){document.open();document.write(h);document.close()},0)})
.catch(function(e){fail('3D 화면을 불러오지 못했습니다. 새로 고침해 주세요. / Failed to load the 3D view. ('+(e&&e.message||e)+')')});
})();`;

/** 로더 HTML. parts = 조각 수, v = 버전(캐시 무효화), size = 압축본 합계, raw = 압축 전 크기, title = 첫 화면 제목 */
export function loaderHtml(parts: number, v: string, size: number, raw: number, title = ''): string {
  const t = esc(cleanTitle(title));
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${t || '3D'}</title></head>
<body style="margin:0;min-height:100vh;background:#17374d;color:#fff;font:15px/1.6 system-ui,-apple-system,'Segoe UI',sans-serif;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center">
<div style="padding:24px;max-width:560px;width:100%;box-sizing:border-box">
<div style="font-size:10px;letter-spacing:.2em;color:#84c4ce">HANBIT · SOLAR STUDIO</div>
${t ? `<div style="font-size:20px;font-weight:700;line-height:1.35;margin:4px 0 16px">${t}</div>` : ''}<div style="height:6px;background:#ffffff26;border-radius:3px;overflow:hidden"><div id="hb-sim-bar" style="height:100%;width:2%;background:#38b2c0;transition:width .2s"></div></div>
<p id="hb-sim-msg" style="margin:10px 0 0;font-size:13px;color:#c5d8e4">3D 화면을 불러오는 중… / Loading 3D…</p>
</div>
<script ${LOADER_MARK} data-parts="${parts}" data-v="${v}" data-size="${size}" data-raw="${raw}">${LOADER_JS}</script>
</body></html>
`;
}
