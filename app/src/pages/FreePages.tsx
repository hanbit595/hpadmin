// 사업 페이지(자유 페이지): 목록 → 편집. 게시판 글쓰기 편집기(RichEditor) 재사용.
// - editor_mode html: HTML 모드로 열고 편집기 전환 시 경고, 관리자만. visual: 편집기(편집자 가능, HTML 버튼 없음)
// - 본문을 이미지로 교체(사진 1장 + alt 필수), 사진 넣을 때 alt 입력
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SITE } from '../../shared/boards';
import { FREE_GROUPS } from '../../shared/free';
import { request } from '../api';
import { displayHtml, type AssetCtx } from '../assets';
import { Card, DocLayout } from '../docs/ui';
import type { Msg } from '../docs/useDoc';
import { assetRef } from '../editor/extensions';
import RichEditor, { type BodyMode } from '../editor/RichEditor';
import { pathOf, type Lang } from '../nav';
import { linkClick, setLeaveGuard } from '../router';
import { addImages, uploadUsed } from '../upload';
import { CSS } from './Preview';

interface Row {
  name: string;
  title: string;
  path: string;
  mode: 'visual' | 'html';
  group: string;
  broken?: boolean;
}

export function FreeList({ lang, isAdmin, onExpired }: { lang: Lang; isAdmin: boolean; onExpired: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    void request<{ items: Row[] }>('GET', `/api/free/${lang}`).then((r) => {
      if (r.status === 401) return onExpired();
      if (!r.ok || !r.data) return setError(r.error ?? '목록을 읽지 못했습니다.');
      setRows(r.data.items);
    });
  }, [lang, onExpired]);
  if (error) return <p className="msg-error">{error}</p>;
  if (!rows) return <div className="loading">불러오는 중…</div>;
  // 묶음 = 홈페이지 메뉴의 대메뉴(메뉴에 없으면 기본 묶음), 메뉴 순서대로
  const groups = [...new Set([...rows.map((r) => r.group), ...FREE_GROUPS.map((g) => g.title), '기타'])];
  return (
    <div className="editor-page">
      <div className="ed-bar">
        <span className="crumb-inline">사업 페이지</span>
        <span className="ed-title">사업 페이지 {lang === 'en' ? '(영문)' : '(국문)'}</span>
      </div>
      <div className="doc-note">
        홈페이지의 사업분야·제품·탄소중립·정부지원·ESG 페이지 본문입니다. 주소는 바꿀 수 없습니다.
        {!isAdmin && ' HTML 로 만든 페이지는 배치 보호를 위해 관리자만 고칠 수 있습니다.'}
      </div>
      <p className="muted">편집기로 수정: 글자·사진을 화면에서 바로 고칩니다(편집자 가능) · 코드로 수정(관리자): 배치가 복잡한 페이지라 HTML 코드를 직접 고칩니다.</p>
      {groups.map((g) => {
        const list = rows.filter((r) => r.group === g);
        if (!list.length) return null;
        return (
          <Card key={g} title={g}>
            <ul className="free-list">
              {list.map((r) => {
                const locked = r.mode === 'html' && !isAdmin;
                const to = pathOf(lang, `free/${r.name}`);
                return (
                  <li key={r.name} className="card-row wrap">
                    {locked ? <span className="muted">{r.title}</span> : <a href={to} onClick={linkClick(to)}>{r.title}</a>}
                    <small className="muted">{r.path}</small>
                    <span className="ed-gap" />
                    <small className={`chip${r.mode === 'visual' ? ' on' : ''}`}>{r.mode === 'visual' ? '편집기로 수정' : '코드로 수정(관리자)'}</small>
                    {locked && <small className="muted">관리자만</small>}
                    {r.broken && <small className="msg-error">파일 형식 오류</small>}
                  </li>
                );
              })}
            </ul>
          </Card>
        );
      })}
    </div>
  );
}

const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function freePreview(lang: Lang, body: string, ctx: AssetCtx): string {
  const css = [...CSS, ...(lang === 'en' ? ['theme/basic/css/layout_en.css'] : [])].map((c) => `<link rel="stylesheet" href="${SITE}/${c}">`).join('\n');
  return `<!doctype html><html lang="${lang}" class="sok"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
${css}<style>html,body{overflow-x:hidden}a{pointer-events:none}</style></head>
<body class="pc sub lang_${lang === 'en' ? 'en_US' : 'ko_KR'}"><div id="wrap"><div id="container">${displayHtml(body, ctx)}</div></div></body></html>`;
}

export function FreeEditor({ lang, name, isAdmin, onExpired }: { lang: Lang; name: string; isAdmin: boolean; onExpired: () => void }) {
  const [loaded, setLoaded] = useState<{ sha: string; fm: Record<string, unknown>; branch: string; resolved: Record<string, string>; frameHead: boolean } | null>(null);
  const [error, setError] = useState('');
  const [body, setBody] = useState('');
  const [initial, setInitial] = useState('');
  const [mode, setMode] = useState<BodyMode>('editor');
  const [msg, setMsg] = useState<Msg>(null);
  const [saving, setSaving] = useState(false);
  const [sync, setSync] = useState(0);
  const [swap, setSwap] = useState<{ file: File | null; alt: string } | null>(null);

  useEffect(() => {
    void request<{ sha: string; fm: Record<string, unknown>; body: string; branch: string; resolved: Record<string, string>; frameHead: boolean }>(
      'GET',
      `/api/free/${lang}/${name}`,
    ).then((r) => {
      if (r.status === 401) return onExpired();
      if (!r.ok || !r.data) return setError(r.error ?? '읽지 못했습니다.');
      const d = r.data;
      assetRef.current = { branch: d.branch, resolved: d.resolved };
      setMode(String(d.fm.editor_mode) === 'visual' ? 'editor' : 'html');
      setLoaded(d);
      setBody(d.body);
      setInitial(d.body);
    });
  }, [lang, name, onExpired]);

  const dirty = !!loaded && body !== initial;
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  });
  useEffect(() => {
    setLeaveGuard(() => dirtyRef.current);
    return () => setLeaveGuard(null);
  }, []);

  const ctx: AssetCtx = useMemo(() => (loaded ? { branch: loaded.branch, resolved: loaded.resolved } : { branch: 'main' }), [loaded]);
  const preview = useMemo(() => freePreview(lang, body, ctx), [lang, body, ctx]);
  const [shown, setShown] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setShown(preview), 400);
    return () => clearTimeout(t);
  }, [preview]);

  const onImages = useCallback(async (files: File[]) => {
    const { paths, errors } = await addImages(files);
    if (errors.length) setMsg({ kind: 'error', text: errors.join(' ') });
    return paths;
  }, []);

  if (error)
    return (
      <section className="card placeholder denied">
        <p>{error}</p>
        <a className="btn-outline" href={pathOf(lang, 'free')} onClick={linkClick(pathOf(lang, 'free'))}>
          목록으로
        </a>
      </section>
    );
  if (!loaded) return <div className="loading">불러오는 중…</div>;
  const isHtmlPage = String(loaded.fm.editor_mode) !== 'visual';
  const title = String(loaded.fm.title ?? name);
  const sitePath = String(loaded.fm.path ?? '');

  async function save() {
    setSaving(true);
    setMsg(null);
    const upErr = await uploadUsed(body);
    if (upErr) {
      setSaving(false);
      return setMsg({ kind: 'error', text: `${upErr} 저장하지 않았습니다. 다시 저장해 주세요.` });
    }
    const r = await request<{ sha: string; unchanged?: boolean; branch?: string; removed?: string[]; body?: string }>('PUT', `/api/free/${lang}/${name}`, {
      sha: loaded!.sha,
      body,
    });
    setSaving(false);
    if (r.status === 401) return onExpired();
    if (!r.ok || !r.data) return setMsg({ kind: 'error', text: r.error ?? '저장하지 못했습니다.' });
    const d = r.data;
    const saved = d.body ?? body;
    setLoaded({ ...loaded!, sha: d.sha });
    setBody(saved);
    setInitial(saved);
    if (saved !== body) setSync((n) => n + 1);
    const removed = d.removed?.length ? ` 안전하지 않은 코드(${d.removed.join(', ')})는 빼고 저장했습니다.` : '';
    const branch = d.branch ?? loaded!.branch;
    setMsg({
      kind: 'ok',
      text: d.unchanged
        ? `바뀐 내용이 없어 저장하지 않았습니다.${removed}`
        : `저장했습니다. 1~2분 뒤 홈페이지에 반영됩니다.${removed}${branch !== 'main' ? ` (지금은 시험 저장소 ${branch} 에 저장되어 실제 홈페이지에는 반영되지 않습니다.)` : ''}`,
    });
  }

  async function applySwap() {
    if (!swap?.file || !swap.alt.trim()) return;
    const paths = await onImages([swap.file]);
    if (!paths.length) return;
    setBody(`<p><img src="${escAttr(paths[0])}" alt="${escAttr(swap.alt.trim())}"></p>`);
    setSync((n) => n + 1);
    setSwap(null);
  }

  const notes = [
    isHtmlPage && 'HTML 로 만든 페이지라 HTML 모드로 열었습니다. 편집기로 바꾸면 배치·슬라이드가 깨질 수 있습니다.',
    body.includes('<!--hb-script') && '<!--hb-script-… --> 주석은 슬라이드가 들어갈 자리입니다. 지우지 마세요.',
    loaded.frameHead && '맨 위 제목·소개 문구는 홈페이지 틀에 있어 여기서 고치지 않습니다.',
    '저장할 때 script·on…= 속성·javascript: 주소·YouTube 외 iframe 은 자동으로 빠집니다.',
  ].filter(Boolean);

  return (
    <DocLayout
      title={`${title}${lang === 'en' ? ' (영문)' : ''}`}
      group="사업 페이지"
      dirty={dirty}
      saving={saving}
      onSave={() => void save()}
      msg={msg}
      siteUrl={`${SITE}${sitePath.startsWith('/') ? sitePath : `/${sitePath}`}`}
      note={
        <>
          {notes.map((n) => (
            <div key={String(n)}>{n}</div>
          ))}
        </>
      }
      preview={
        <div className="pv">
          <div className="pv-head">
            <span className="pv-title">미리보기 · 실제 홈페이지 CSS(본문 영역만)</span>
          </div>
          <div className="pv-frame" style={{ height: 642 }}>
            <iframe title="홈페이지 미리보기" sandbox="allow-same-origin" srcDoc={shown} style={{ width: '100%', height: 640 }} />
          </div>
        </div>
      }
    >
      <Card
        title={`본문 · 주소 ${sitePath}`}
        actions={
          <button type="button" className="btn-outline" onClick={() => setSwap({ file: null, alt: '' })}>
            본문을 이미지로 교체
          </button>
        }
      >
        <RichEditor
          key={sync}
          html={body}
          mode={mode}
          onModeChange={setMode}
          onChange={setBody}
          onImages={onImages}
          syncKey={sync}
          askAlt
          htmlDisabled={!isAdmin}
          editorWarning={isHtmlPage ? '이 페이지는 HTML 로 만든 페이지입니다. 편집기로 바꾸면 배치·슬라이드가 깨질 수 있습니다. 바꿀까요?' : undefined}
        />
      </Card>
      {swap && (
        <div className="modal-back" role="presentation">
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="swap-title">
            <h2 id="swap-title">본문을 이미지로 교체</h2>
            <p>지금 본문 전체가 이미지 1장으로 바뀝니다(저장 전에는 새로 고침으로 되돌릴 수 있음).</p>
            <label className="f">
              <span>이미지 *</span>
              <input type="file" accept="image/jpeg,image/png,image/gif,image/webp" onChange={(e) => setSwap({ ...swap, file: e.target.files?.[0] ?? null })} />
            </label>
            <label className="f">
              <span>설명 문구(alt) *</span>
              <input value={swap.alt} maxLength={300} placeholder="예: 태양광 구조물 제품 소개" onChange={(e) => setSwap({ ...swap, alt: e.target.value })} />
              <small>화면을 못 보는 분께 읽어 주는 글입니다. 이미지 속 글자 내용을 적어 주세요.</small>
            </label>
            <div className="modal-btns">
              <button type="button" className="btn-outline" onClick={() => setSwap(null)}>
                취소
              </button>
              <button type="button" className="btn-save" disabled={!swap.file || !swap.alt.trim()} onClick={() => void applySwap()}>
                교체
              </button>
            </div>
          </div>
        </div>
      )}
    </DocLayout>
  );
}
