// 사업 페이지 전용 편집기 구성: 원본 HTML 을 빠짐없이 담는 범용 노드
// - 모든 태그의 모든 속성(class·id·style·data-* 등)을 그대로 보관(at), 태그 이름도 보관(tag)
// - 블록: 블록 자식이 있으면 box(안에 블록), 없으면 line(안에 글자). div·section·figure·표·목록 등 전부
// - 글자 꾸밈(b·span·a 등): 범용 표시(inl), 내용 없는 꾸밈·img·br·iframe·주석: 범용 조각(atom)
// - 블록 사이에 섞인 글자는 이름 없는 글자 묶음(hb-text, 내보낼 때 지움)으로 담는다
// 편집기 HTML ↔ 원본 비교·병합은 ./preserve.ts
import { Mark, Node, generateHTML, generateJSON, type Extensions } from '@tiptap/core';
import { Dropcursor, Gapcursor, UndoRedo } from '@tiptap/extensions';
import { displayUrl } from '../assets';
import { assetRef } from './extensions';
import { fromEditor, mergeHtml } from './preserve';

type Attrs = [string, string][];

const INLINE_MARK = new Set([
  'a', 'abbr', 'b', 'cite', 'code', 'del', 'em', 'font', 'i', 'ins', 'kbd', 'label', 'mark', 'q', 's', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'time', 'u',
]);
const INLINE_ATOM = new Set(['img', 'br', 'wbr', 'iframe', 'input', 'video', 'audio', 'embed', 'object', 'svg', 'canvas', 'hb-comment']);
const VOID = new Set(['img', 'br', 'wbr', 'hr', 'input', 'embed', 'source', 'col', 'area', 'meta', 'link', 'param', 'track']);

const tagOf = (el: Element) => el.tagName.toLowerCase();
const isEmptyEl = (el: Element) => el.children.length === 0 && !(el.textContent ?? '').trim();

function hasBlock(el: Element): boolean {
  return [...el.children].some((c) => kind(c) === 'block');
}

function kind(el: Element): 'atom' | 'mark' | 'block' {
  const t = tagOf(el);
  if (INLINE_ATOM.has(t)) return 'atom';
  if (INLINE_MARK.has(t)) return hasBlock(el) ? 'block' : isEmptyEl(el) ? 'atom' : 'mark';
  return 'block';
}

function attrsOf(el: Element): Attrs {
  return [...el.attributes].filter((a) => a.name !== 'data-hb-src').map((a) => [a.name, a.value]);
}

/** 표 안에 브라우저가 스스로 넣은 tbody(원본에 없음)는 hb-skip 으로 담아 내보낼 때 지운다 */
function blockTag(el: Element): string {
  const t = tagOf(el);
  return t === 'tbody' && !el.hasAttribute('data-hb-src') ? 'hb-skip' : t;
}

const obj = (at: Attrs) => Object.fromEntries(at.filter(([k]) => /^[a-zA-Z_:][\w:.-]*$/.test(k)));

/** 편집기 화면에서는 class·id 를 data- 로 바꿔 관리자 화면 CSS 와 섞이지 않게(저장 HTML 은 그대로) */
function viewEl(tag: string, at: Attrs): HTMLElement {
  const el = document.createElement(tag === 'hb-skip' ? 'tbody' : tag);
  for (const [k, v] of at) {
    const name = k === 'class' ? 'data-hbcls' : k === 'id' ? 'data-hbid' : k;
    try {
      el.setAttribute(name, v);
    } catch {
      // 이상한 속성 이름은 화면에서만 생략
    }
  }
  return el;
}

const commonAttrs = (def: string) => ({
  tag: { default: def, rendered: false, parseHTML: (el: HTMLElement) => blockTag(el) },
  at: { default: [] as Attrs, rendered: false, parseHTML: (el: HTMLElement) => attrsOf(el) },
});

const Doc = Node.create({ name: 'doc', topNode: true, content: '(htext | block)*' });
const Text = Node.create({ name: 'text', group: 'inline' });

/** 블록 사이에 섞인 글자 묶음(원본에는 감싸는 태그 없음) */
const HText = Node.create({
  name: 'htext',
  content: 'inline*',
  priority: 1000,
  parseHTML: () => [{ tag: 'hb-text', priority: 100 }],
  renderHTML: () => ['hb-text', 0],
});

const Box = Node.create({
  name: 'box',
  group: 'block',
  content: '(htext | block)*',
  defining: true,
  isolating: true,
  addAttributes: () => commonAttrs('div'),
  parseHTML: () => [{ tag: '*', priority: 20, getAttrs: (el: HTMLElement) => (kind(el) === 'block' && hasBlock(el) ? {} : false) }],
  renderHTML: ({ node }) => {
    const tag = String(node.attrs.tag);
    return VOID.has(tag) ? [tag, obj(node.attrs.at)] : [tag, obj(node.attrs.at), 0];
  },
  addNodeView: () => ({ node }) => {
    const dom = viewEl(String(node.attrs.tag), node.attrs.at as Attrs);
    return { dom, contentDOM: VOID.has(String(node.attrs.tag)) ? undefined : dom, ignoreMutation: (m) => m.type === 'attributes' };
  },
});

const Line = Node.create({
  name: 'line',
  group: 'block',
  content: 'inline*',
  defining: true,
  addAttributes: () => commonAttrs('p'),
  parseHTML: () => [{ tag: '*', priority: 19, getAttrs: (el: HTMLElement) => (kind(el) === 'block' && !hasBlock(el) ? {} : false) }],
  renderHTML: ({ node }) => {
    const tag = String(node.attrs.tag);
    return VOID.has(tag) ? [tag, obj(node.attrs.at)] : [tag, obj(node.attrs.at), 0];
  },
  addNodeView: () => ({ node }) => {
    const dom = viewEl(String(node.attrs.tag), node.attrs.at as Attrs);
    return { dom, contentDOM: VOID.has(String(node.attrs.tag)) ? undefined : dom, ignoreMutation: (m) => m.type === 'attributes' };
  },
});

/** 내용 없는 꾸밈·사진·줄바꿈·iframe·주석 */
const Atom = Node.create({
  name: 'atom',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes: () => ({
    tag: { default: 'br', rendered: false, parseHTML: (el: HTMLElement) => tagOf(el) },
    at: { default: [] as Attrs, rendered: false, parseHTML: (el: HTMLElement) => attrsOf(el) },
  }),
  parseHTML: () => [{ tag: '*', priority: 21, getAttrs: (el: HTMLElement) => (kind(el) === 'atom' ? {} : false) }],
  renderHTML: ({ node }) => [String(node.attrs.tag), obj(node.attrs.at)],
  addNodeView: () => ({ node }) => {
    const tag = String(node.attrs.tag);
    const at = node.attrs.at as Attrs;
    const get = (k: string) => at.find(([n]) => n === k)?.[1] ?? '';
    if (tag === 'img') {
      const img = viewEl('img', at.filter(([k]) => k !== 'src'));
      img.setAttribute('src', displayUrl(get('src'), assetRef.current));
      return { dom: img };
    }
    if (tag === 'br') return { dom: document.createElement('br') };
    const chip = document.createElement('span');
    chip.contentEditable = 'false';
    if (tag === 'hb-comment') {
      const c = get('data-c');
      const isSlide = /^\s*hb-script/.test(c);
      chip.className = `rte-chip${isSlide ? ' slide' : ' comment'}`;
      chip.textContent = isSlide ? '슬라이드 자리(지우지 마세요)' : '주석';
      chip.title = isSlide ? c.trim() : '숨은 설명(주석). 홈페이지에 보이지 않습니다.';
    } else if (tag === 'iframe') {
      chip.className = 'rte-chip video';
      chip.textContent = `▶ 동영상 ${get('src').replace(/^https?:\/\/(www\.)?/, '').slice(0, 60)}`;
    } else {
      // 내용 없는 꾸밈(아이콘 등): 화면에는 작은 표시만
      chip.className = 'rte-chip icon';
      chip.title = `<${tag}> 표시(아이콘 등)`;
    }
    return { dom: chip };
  },
});

/** 글자 꾸밈(b·span·a 등) 범용. 같은 종류가 겹쳐도 되게(excludes 없음) */
const Inl = Mark.create({
  name: 'inl',
  excludes: '',
  inclusive: true, // 꾸민 글자 끝에서 이어 쓰면 같은 꾸밈 안에 들어가게
  spanning: true,
  addAttributes: () => ({
    tag: { default: 'span', rendered: false, parseHTML: (el: HTMLElement) => tagOf(el) },
    at: { default: [] as Attrs, rendered: false, parseHTML: (el: HTMLElement) => attrsOf(el) },
  }),
  parseHTML: () => [{ tag: '*', priority: 18, getAttrs: (el: HTMLElement) => (kind(el) === 'mark' ? {} : false) }],
  renderHTML: ({ mark }) => [String(mark.attrs.tag), obj(mark.attrs.at), 0],
});

/** Enter = 줄바꿈(<br>). 문단을 나누면 원본 배치(class)가 복사·변형되므로 */
const BreakKey = Node.create({
  name: 'hbBreakKey',
  addKeyboardShortcuts() {
    const br = () => this.editor.commands.insertContent({ type: 'atom', attrs: { tag: 'br', at: [] } });
    return { Enter: br, 'Shift-Enter': br, 'Mod-Enter': br };
  },
});

export function freeExtensions(): Extensions {
  return [Doc, Text, HText, Box, Line, Atom, Inl, BreakKey, UndoRedo, Dropcursor, Gapcursor];
}

/** 편집기로 열었다 그대로 내보내면 원본과 글자까지 같은지(같으면 "깨질 수 있음" 경고 없음) */
export function freeRoundTrip(html: string): boolean {
  try {
    const ext = freeExtensions();
    return mergeHtml(html, fromEditor(generateHTML(generateJSON(toEditor(html), ext), ext))) === html;
  } catch {
    return false;
  }
}

/** 원본 HTML → 편집기에 넣을 HTML(주석은 조각으로, 원래 있던 tbody 표시) */
export function toEditor(html: string): string {
  return html
    .replace(/<!--([\s\S]*?)-->/g, (_m, c: string) => `<hb-comment data-c="${c.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}"></hb-comment>`)
    .replace(/<tbody\b/gi, '<tbody data-hb-src');
}
