// 사업 페이지: 편집기 결과를 원본 HTML 에 "바뀐 곳만" 반영
// 원본과 편집기 결과를 태그·글자 조각으로 나눠 비교(공백·속성 순서 무시)하고, 같은 조각은 원본 글자를 그대로 쓴다.
// → 열었다 그대로 저장하면 원본과 글자 하나까지 같고, 글자 하나를 고치면 그 글자만 바뀐다.

interface Tok {
  t: 'c' | 'o' | 'e' | 'x' | 'w'; // 주석·여는 태그·닫는 태그·글자·공백만
  raw: string;
  key: string;
}

const TOKEN_RE = /<!--[\s\S]*?-->|<\/?[a-zA-Z][^\s/>]*(?:"[^"]*"|'[^']*'|[^'">])*>|[^<]+|</g;
const ATTR_RE = /([^\s"'>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g;
const WS = /[ \t\n\r\f]+/g;

let decoder: HTMLTextAreaElement | null = null;
export function decode(s: string): string {
  if (!s.includes('&')) return s;
  decoder ??= document.createElement('textarea');
  decoder.innerHTML = s;
  return decoder.value;
}

function tagKey(raw: string): { t: 'o' | 'e'; key: string } {
  const m = /^<(\/?)([a-zA-Z][^\s/>]*)([\s\S]*?)\/?>$/.exec(raw)!;
  const name = m[2].toLowerCase();
  if (m[1]) return { t: 'e', key: `/${name}` };
  const attrs: string[] = [];
  for (const a of m[3].matchAll(ATTR_RE)) {
    const v = a[2] ? decode(a[2].replace(/^["']|["']$/g, '')).replace(WS, ' ').trim() : '';
    attrs.push(`${a[1].toLowerCase()}=${JSON.stringify(v)}`);
  }
  return { t: 'o', key: `<${name} ${attrs.sort().join(' ')}>` };
}

export function tokenize(html: string): Tok[] {
  const out: Tok[] = [];
  for (const m of html.matchAll(TOKEN_RE)) {
    const raw = m[0];
    if (raw.startsWith('<!--')) out.push({ t: 'c', raw, key: raw });
    else if (raw.length > 1 && raw[0] === '<') out.push({ raw, ...tagKey(raw) });
    else {
      const key = decode(raw).replace(WS, ' ').trim();
      out.push({ t: key ? 'x' : 'w', raw, key: key ? `#${key}` : '' });
    }
  }
  return out;
}

/** 편집기 HTML → 원본과 같은 모양(hb-text·hb-skip 지움, hb-comment → 주석) */
export function fromEditor(html: string): string {
  return html
    .replace(/<\/?hb-(?:text|skip)>/g, '')
    .replace(/<hb-comment data-c="([^"]*)"><\/hb-comment>/g, (_m, c: string) => `<!--${decode(c)}-->`);
}

// ───── 글자 조각 안의 최소 변경(공백 덩어리는 공백 1칸으로 보고 비교, 원본 줄바꿈·들여쓰기는 유지) ─────
function units(raw: string): { raw: string; v: string }[] {
  return [...raw.matchAll(/&#?\w+;|[ \t\n\r\f]+|[\s\S]/gu)].map((m) => ({
    raw: m[0],
    v: /^[ \t\n\r\f]+$/.test(m[0]) ? ' ' : m[0][0] === '&' ? decode(m[0]) : m[0],
  }));
}

function mergeText(oldRaw: string, newRaw: string): string {
  const a = units(oldRaw);
  const b = units(newRaw);
  // 앞뒤 공백은 원본 것을 그대로
  const lead = (u: typeof a) => (u.length && u[0].v === ' ' ? 1 : 0);
  const trail = (u: typeof a) => (u.length > lead(u) && u[u.length - 1].v === ' ' ? 1 : 0);
  const a0 = lead(a);
  const a1 = a.length - trail(a);
  const b0 = lead(b);
  const b1 = b.length - trail(b);
  let p = 0;
  while (a0 + p < a1 && b0 + p < b1 && a[a0 + p].v === b[b0 + p].v) p++;
  let s = 0;
  while (s < a1 - a0 - p && s < b1 - b0 - p && a[a1 - 1 - s].v === b[b1 - 1 - s].v) s++;
  const j = (u: typeof a, from: number, to: number) => u.slice(from, to).map((x) => x.raw).join('');
  return j(a, 0, a0 + p) + j(b, b0 + p, b1 - s) + j(a, a1 - s, a.length);
}

type Op = { k: 'same'; a: number; b: number } | { k: 'del'; a: number } | { k: 'ins'; b: number };

/** 의미 있는 조각(공백만인 것 제외)끼리 최장 공통 부분으로 비교 */
function diff(A: string[], B: string[]): Op[] {
  let pre = 0;
  while (pre < A.length && pre < B.length && A[pre] === B[pre]) pre++;
  let suf = 0;
  while (suf < A.length - pre && suf < B.length - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) suf++;
  const ops: Op[] = [];
  for (let i = 0; i < pre; i++) ops.push({ k: 'same', a: i, b: i });
  const n = A.length - pre - suf;
  const m = B.length - pre - suf;
  if (n * m <= 6_000_000) {
    // L[i][j] = A[pre+i..], B[pre+j..] 의 공통 길이
    const W = m + 1;
    const L = new Int32Array((n + 1) * W);
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        L[i * W + j] = A[pre + i] === B[pre + j] ? L[(i + 1) * W + j + 1] + 1 : Math.max(L[(i + 1) * W + j], L[i * W + j + 1]);
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (A[pre + i] === B[pre + j]) ops.push({ k: 'same', a: pre + i++, b: pre + j++ });
      else if (L[(i + 1) * W + j] >= L[i * W + j + 1]) ops.push({ k: 'del', a: pre + i++ });
      else ops.push({ k: 'ins', b: pre + j++ });
    }
    while (i < n) ops.push({ k: 'del', a: pre + i++ });
    while (j < m) ops.push({ k: 'ins', b: pre + j++ });
  } else {
    for (let i = 0; i < n; i++) ops.push({ k: 'del', a: pre + i });
    for (let j = 0; j < m; j++) ops.push({ k: 'ins', b: pre + j });
  }
  for (let i = 0; i < suf; i++) ops.push({ k: 'same', a: A.length - suf + i, b: B.length - suf + i });
  return ops;
}

/** 원본(base)에 편집기 결과(edited, fromEditor 거친 HTML)를 바뀐 곳만 반영 */
export function mergeHtml(base: string, edited: string): string {
  const ta = tokenize(base);
  const tb = tokenize(edited).filter((t) => t.t !== 'w');
  const sigA = ta.map((t, i) => (t.t === 'w' ? -1 : i)).filter((i) => i >= 0);
  const A = sigA.map((i) => ta[i].key);
  const B = tb.map((t) => t.key);
  if (A.length === B.length && A.every((k, i) => k === B[i])) return base;
  const ops = diff(A, B);

  // 원본 조각 i 앞의 공백 조각들(그 조각에 딸린 것으로 봄)
  const gapBefore = (si: number) => {
    const start = si === 0 ? 0 : sigA[si - 1] + 1;
    return ta.slice(start, sigA[si]).map((t) => t.raw).join('');
  };
  let out = '';
  let k = 0;
  while (k < ops.length) {
    const op = ops[k];
    if (op.k === 'same') {
      out += gapBefore(op.a) + ta[sigA[op.a]].raw;
      k++;
      continue;
    }
    // 바뀐 덩어리: 연속된 del·ins 를 모은다
    const dels: number[] = [];
    const ins: number[] = [];
    while (k < ops.length && ops[k].k !== 'same') {
      const o = ops[k++];
      if (o.k === 'del') dels.push(o.a);
      else if (o.k === 'ins') ins.push(o.b);
    }
    const pairText = dels.length === ins.length && dels.every((a, i) => ta[sigA[a]].t === 'x' && tb[ins[i]].t === 'x');
    if (pairText) {
      dels.forEach((a, i) => (out += gapBefore(a) + mergeText(ta[sigA[a]].raw, tb[ins[i]].raw)));
    } else {
      // 지운 원본 조각은 그 앞 공백과 함께 빼고, 새 조각은 편집기 글자 그대로
      if (dels.length && !ins.length) {
        // 통째로 지운 경우 앞 공백 대신 다음 조각 앞 공백만 남게 함
      } else if (dels.length) out += gapBefore(dels[0]);
      out += ins.map((b) => tb[b].raw).join('');
    }
  }
  // 끝 공백
  const lastSig = sigA.length ? sigA[sigA.length - 1] : -1;
  out += ta.slice(lastSig + 1).map((t) => t.raw).join('');
  return out;
}

/** 배치 코드 표시 개수(class 속성 + 주석). 편집기 저장 전 줄어들었는지 확인용 */
export function layoutMarks(html: string): number {
  let n = 0;
  for (const t of tokenize(html)) {
    if (t.t === 'c') n++;
    else if (t.t === 'o' && /\sclass\s*=/i.test(t.raw)) n++;
  }
  return n;
}
