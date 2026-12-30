// 홍보센터 > 시뮬레이션(관리자 전용): 사례 목록 · 사례 편집(3D 파일 브라우저 변환 포함) · 공개 설정
// 사례 = hopage cms/(en/)simulation/<slug>.md, 3D 파일 = uploads/sim/<slug>.html, 설정 = 언어별 site.yml simulation_public·simulation_intro
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CATEGORIES, kstNow, type Lang } from '../../shared/boards';
import { CAT_EN, SIM_RESERVED, SIM_SLUG_RE, checkSim, viewerFile, youtubeId } from '../../shared/sim';
import { api, request, type PostRow } from '../api';
import { displayUrl, type AssetCtx } from '../assets';
import { Area, DocLayout, Card, Switch } from '../docs/ui';
import { useDoc } from '../docs/useDoc';
import RichEditor, { type BodyMode } from '../editor/RichEditor';
import { pathOf } from '../nav';
import { linkClick, navigate, setLeaveGuard } from '../router';
import { ConvertError, convertSimHtml, type ConvertResult } from '../sim/convert';
import { gzipText, uploadViewer } from '../sim/upload';
import { loaderHtml, partsDir } from '../../shared/simloader';
import { addImages, sizeLabel, uploadUsed } from '../upload';
import { ImageField } from './fields';

type P = { lang: Lang; onExpired: () => void };
const SITE_SIM: Record<Lang, string> = {
  ko: 'https://hanbitinnotech.com/page/simulation.html',
  en: 'https://hanbitinnotech.com/en/page/simulation.html',
};
const ytThumb = (vid: string) => `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
const catLabel = (c: string, lang: Lang) => (lang === 'en' ? `${c} (${CAT_EN[c] ?? c})` : c);

interface Row {
  slug: string;
  sha: string;
  title: string;
  categories: string[];
  thumbnail: string;
  vid: string;
  visible: boolean;
  order: number;
  date: string;
  viewer: string;
  kwp: string;
  error?: string;
}

// ───────────── 목록 ─────────────
export function SimList({ lang, onExpired }: P) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [branch, setBranch] = useState('main');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const load = useCallback(async () => {
    const r = await request<{ items: Row[]; branch: string }>('GET', `/api/sim/${lang}`);
    if (r.status === 401) return onExpired();
    if (!r.ok || !r.data) return setError(r.error ?? '목록을 읽지 못했습니다.');
    setRows(r.data.items);
    setBranch(r.data.branch);
  }, [lang, onExpired]);
  useEffect(() => {
    void load();
  }, [load]);

  async function toggle(row: Row) {
    setBusy(row.slug);
    const r = await request('PUT', `/api/sim/${lang}/${row.slug}`, { sha: row.sha, fields: { visible: !row.visible } });
    setBusy('');
    if (r.status === 401) return onExpired();
    if (!r.ok) return setError(r.error ?? '바꾸지 못했습니다.');
    await load();
  }

  const ctx: AssetCtx = { branch };
  const newPath = pathOf(lang, 'sim/new');
  const setPath = pathOf(lang, 'sim/settings');
  return (
    <>
      <div className="list-head">
        <div className="list-head-text">
          <h1 className="page-title">시뮬레이션{lang === 'en' ? ' (Simulation)' : ''}</h1>
          <p className="page-desc">
            전체 {rows?.length ?? '·'}건 · 노출을 끈 사례와 공개 설정이 꺼져 있으면 홈페이지에 보이지 않습니다
            {branch !== 'main' && <span className="branch-tag">시험 저장소: {branch}</span>}
          </p>
        </div>
        <a className="topbar-link list-site" href={SITE_SIM[lang]} target="_blank" rel="noopener noreferrer">
          홈페이지에서 보기 ↗
        </a>
        <a className="btn-outline" href={setPath} onClick={linkClick(setPath)}>
          공개 설정·소개 문구
        </a>
        <a className="btn-new" href={newPath} onClick={linkClick(newPath)}>
          + 새 사례
        </a>
      </div>
      {error && <div className="notice notice-error">{error}</div>}
      <div className="table-box">
        <table className="post-table">
          <thead>
            <tr>
              <th className="col-thumb">썸네일</th>
              <th>현장명</th>
              <th>3D</th>
              <th>순서</th>
              <th>노출</th>
              <th className="col-act">관리</th>
            </tr>
          </thead>
          <tbody>
            {!rows && !error && (
              <tr>
                <td colSpan={6} className="empty">
                  불러오는 중…
                </td>
              </tr>
            )}
            {rows?.length === 0 && (
              <tr>
                <td colSpan={6} className="empty">
                  아직 사례가 없습니다. [+ 새 사례]를 눌러 주세요.
                </td>
              </tr>
            )}
            {rows?.map((r) => {
              const edit = pathOf(lang, `sim/${r.slug}`);
              const thumb = r.thumbnail ? displayUrl(r.thumbnail, ctx) : r.vid ? ytThumb(r.vid) : '';
              return (
                <tr key={r.slug}>
                  <td>
                    <div className="thumb">{thumb && <img src={thumb} alt="" loading="lazy" />}</div>
                  </td>
                  <td className="col-title">
                    <a href={edit} onClick={linkClick(edit)}>
                      {r.title}
                    </a>
                    <div className="sub">
                      {r.categories.join(', ')}
                      {r.kwp && ` · ${r.kwp} kWp`} · {r.slug}
                    </div>
                    {r.error && <div className="row-error">{r.error}</div>}
                  </td>
                  <td className="col-cat">{r.viewer ? '있음' : '—'}</td>
                  <td className="col-cat">{r.order}</td>
                  <td>
                    <span className={`state ${r.visible ? 'state-public' : 'state-hidden'}`}>{r.visible ? '노출' : '숨김'}</span>
                  </td>
                  <td className="col-act">
                    <a className="act-link" href={edit} onClick={linkClick(edit)}>
                      수정
                    </a>
                    <button type="button" className="btn-row" disabled={!!busy || !!r.error} onClick={() => toggle(r)}>
                      {busy === r.slug ? '저장 중…' : r.visible ? '숨기기' : '노출'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ───────────── 편집 ─────────────
interface Form {
  title: string;
  categories: string[];
  kwp: string;
  modules: string;
  arrays: string;
  parking: string;
  youtube: string;
  thumbnail: string;
  viewer: string;
  related: string;
  visible: boolean;
  order: string;
  date: string;
}

const EMPTY: Form = {
  title: '', categories: [], kwp: '', modules: '', arrays: '', parking: '', youtube: '', thumbnail: '', viewer: '', related: '',
  visible: true, order: '0', date: kstNow().slice(0, 10),
};

function toForm(fm: Record<string, unknown>): Form {
  const s = (k: string) => (typeof fm[k] === 'string' || typeof fm[k] === 'number' ? String(fm[k]) : '');
  const cats = Array.isArray(fm.categories) ? fm.categories.map(String) : fm.categories ? [String(fm.categories)] : [];
  return {
    title: s('title'), categories: cats, kwp: s('kwp'), modules: s('modules'), arrays: s('arrays'), parking: s('parking'),
    youtube: s('youtube'), thumbnail: s('thumbnail'), viewer: s('viewer'), related: s('related'),
    visible: fm.visible !== false, order: s('order') || '0', date: s('date').slice(0, 10),
  };
}

const num = (v: string) => (v.trim() === '' ? '' : Number(v.replace(/,/g, '')));

/** 화면 값 → 저장 칸(숫자 칸은 숫자 또는 '') */
function toFields(f: Form): Record<string, unknown> {
  return {
    title: f.title.trim(), categories: f.categories, kwp: num(f.kwp), modules: num(f.modules), arrays: num(f.arrays), parking: num(f.parking),
    youtube: f.youtube.trim(), thumbnail: f.thumbnail, viewer: f.viewer, related: f.related, visible: f.visible,
    order: f.order.trim() === '' ? 0 : Number(f.order), date: f.date,
  };
}

export function SimEditor({ lang, slug, onExpired }: P & { slug: string }) {
  const isNew = slug === 'new';
  const listPath = pathOf(lang, 'sim');
  const [newSlug, setNewSlug] = useState('');
  const [form, setForm] = useState<Form>(EMPTY);
  const [initial, setInitial] = useState<Form>(EMPTY);
  const [body, setBody] = useState('');
  const [bodyDirty, setBodyDirty] = useState(false);
  const [mode, setMode] = useState<BodyMode>('editor');
  const [sha, setSha] = useState('');
  const [branch, setBranch] = useState('main');
  const [ready, setReady] = useState(isNew);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [delStep, setDelStep] = useState(0);

  useEffect(() => {
    if (isNew) return;
    void (async () => {
      const r = await request<{ sha: string; fm: Record<string, unknown>; body: string; branch: string }>('GET', `/api/sim/${lang}/${slug}`);
      if (r.status === 401) return onExpired();
      if (!r.ok || !r.data) return setLoadError(r.error ?? '사례를 읽지 못했습니다.');
      const f = toForm(r.data.fm);
      setForm(f);
      setInitial(f);
      setBody(r.data.body);
      setSha(r.data.sha);
      setBranch(r.data.branch);
      setReady(true);
    })();
  }, [isNew, lang, slug, onExpired]);

  const fieldsNow = useMemo(() => toFields(form), [form]);
  const changed = useMemo(() => {
    const a = toFields(initial);
    return Object.fromEntries(Object.entries(fieldsNow).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(a[k])));
  }, [fieldsNow, initial]);
  const dirty = isNew ? true : bodyDirty || Object.keys(changed).length > 0;
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty && !(isNew && !form.title && !body);
  });
  useEffect(() => {
    setLeaveGuard(() => dirtyRef.current);
    return () => setLeaveGuard(null);
  }, []);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const ctx: AssetCtx = { branch };
  const showError = useCallback((text: string) => setMsg({ kind: 'error', text }), []);
  const onImages = useCallback(
    async (files: File[]) => {
      const { paths, errors } = await addImages(files);
      if (errors.length) showError(errors.join(' '));
      return paths;
    },
    [showError],
  );
  const vid = youtubeId(form.youtube);

  async function save() {
    const name = isNew ? newSlug.trim() : slug;
    if (isNew && (!SIM_SLUG_RE.test(name) || SIM_RESERVED.includes(name))) return showError('주소 이름(slug)은 영문 소문자·숫자·_·- 로 넣어 주세요(예: subyeon_parking).');
    for (const k of ['kwp', 'modules', 'arrays', 'parking', 'order'] as const)
      if (form[k].trim() && !Number.isFinite(Number(form[k].replace(/,/g, '')))) return showError('숫자 칸에는 숫자만 넣어 주세요.');
    const err = checkSim(fieldsNow, name);
    if (err) return showError(err);
    setSaving(true);
    setMsg(null);
    const upErr = await uploadUsed(JSON.stringify(fieldsNow) + body);
    if (upErr) {
      setSaving(false);
      return showError(`${upErr} 저장하지 않았습니다.`);
    }
    const r = isNew
      ? await request<{ sha: string; branch: string; unchanged?: boolean }>('POST', `/api/sim/${lang}`, { slug: name, fields: fieldsNow, body })
      : await request<{ sha: string; branch: string; unchanged?: boolean }>('PUT', `/api/sim/${lang}/${slug}`, { sha, fields: changed, ...(bodyDirty ? { body } : {}) });
    setSaving(false);
    if (r.status === 401) return onExpired();
    if (!r.ok || !r.data) return showError(r.error ?? '저장하지 못했습니다.');
    if (isNew) {
      dirtyRef.current = false;
      navigate(pathOf(lang, `sim/${name}`), true, true);
      return;
    }
    setSha(r.data.sha);
    setInitial(form);
    setBodyDirty(false);
    const test = (r.data.branch ?? branch) !== 'main';
    setMsg({ kind: 'ok', text: r.data.unchanged ? '바뀐 내용이 없어 저장하지 않았습니다.' : `저장했습니다. 1~2분 뒤 홈페이지에 반영됩니다.${test ? ` (시험 저장소 ${r.data.branch} 에 저장)` : ''}` });
  }

  async function remove() {
    setDelStep(0);
    setSaving(true);
    const r = await request<{ removed: string[] }>('DELETE', `/api/sim/${lang}/${slug}?sha=${sha}`);
    setSaving(false);
    if (r.status === 401) return onExpired();
    if (!r.ok) return showError(r.error ?? '삭제하지 못했습니다.');
    dirtyRef.current = false;
    navigate(listPath, false, true);
  }

  /** 3D 파일을 저장한 뒤 사례의 viewer 칸만 바로 저장(다른 고친 칸은 그대로 남김) */
  async function onViewerSaved(path: string) {
    if (initial.viewer === path) return set('viewer', path);
    const r = await request<{ sha: string }>('PUT', `/api/sim/${lang}/${slug}`, { sha, fields: { viewer: path } });
    if (r.status === 401) return onExpired();
    if (!r.ok || !r.data) return showError(r.error ?? '3D 파일 주소를 사례에 저장하지 못했습니다.');
    setSha(r.data.sha);
    setInitial((i) => ({ ...i, viewer: path }));
    set('viewer', path);
  }

  if (loadError)
    return (
      <section className="card placeholder denied">
        <p>{loadError}</p>
        <a className="btn-outline" href={listPath} onClick={linkClick(listPath)}>
          목록으로
        </a>
      </section>
    );
  if (!ready) return <div className="loading">불러오는 중…</div>;

  return (
    <div className="editor-page">
      <div className="ed-bar">
        <a className="ed-back" href={listPath} onClick={linkClick(listPath)}>
          ‹ 시뮬레이션 목록
        </a>
        <span className="ed-title">{isNew ? '새 사례' : '사례 수정'}</span>
        {!isNew && dirty && <span className="ed-dirty">저장 안 된 변경 있음</span>}
        <span className="ed-gap" />
        {!isNew && (
          <button type="button" className="btn-danger-outline" disabled={saving} onClick={() => setDelStep(1)}>
            삭제
          </button>
        )}
        <button type="button" className="btn-save" disabled={saving} onClick={save}>
          {saving ? '저장 중…' : '저장하고 홈페이지에 반영'}
        </button>
      </div>
      <div className="ed-warn" role="note">
        <span>
          <b>규정상 비공개 현장은 등록 금지.</b> 숨김으로 저장해도 홈페이지 저장소(공개)에 남습니다.
        </span>
      </div>
      {msg && (
        <div className={`notice ${msg.kind === 'ok' ? 'notice-ok' : 'notice-error'}`} role={msg.kind === 'error' ? 'alert' : 'status'}>
          {msg.text}
        </div>
      )}

      <div className="ed-card">
        {isNew && (
          <label className="f">
            <span>
              주소 이름 (slug, 영문) <em>*</em>
            </span>
            <input value={newSlug} placeholder="예: subyeon_parking" maxLength={60} onChange={(e) => setNewSlug(e.target.value.toLowerCase())} />
            <small>홈페이지 주소 simulation/{newSlug || '…'}.html · 3D 파일 /{viewerFile(newSlug || '…')} · 저장 후에는 바꿀 수 없습니다.</small>
          </label>
        )}
        <label className="f">
          <span>
            현장명 <em>*</em>
          </span>
          <input value={form.title} maxLength={200} onChange={(e) => set('title', e.target.value)} />
        </label>
        <div className="f">
          <span>분류 (여러 개 선택 가능)</span>
          <div className="chips">
            {CATEGORIES.map((c) => {
              const on = form.categories.includes(c);
              return (
                <button
                  key={c}
                  type="button"
                  className={`chip${on ? ' on' : ''}`}
                  aria-pressed={on}
                  onClick={() => set('categories', on ? form.categories.filter((x) => x !== c) : [...form.categories, c])}
                >
                  {catLabel(c, lang)}
                </button>
              );
            })}
          </div>
        </div>
        <div className="f-grid3">
          {(
            [
              ['kwp', '설비용량 (kWp)', '예: 209.3'],
              ['modules', '모듈 (장)', '예: 322'],
              ['arrays', '어레이 (개)', '예: 3'],
              ['parking', '주차면 (선택)', '예: 103'],
              ['order', '순서 (작은 수 먼저)', '0'],
            ] as const
          ).map(([k, label, ph]) => (
            <label className="f" key={k}>
              <span>{label}</span>
              <input inputMode="decimal" value={form[k]} placeholder={ph} onChange={(e) => set(k, e.target.value)} />
            </label>
          ))}
          <label className="f">
            <span>날짜</span>
            <input type="date" value={form.date} onChange={(e) => set('date', e.target.value)} />
          </label>
        </div>
        <label className="f">
          <span>
            유튜브 주소 <em>*</em>
          </span>
          <input value={form.youtube} placeholder="https://youtu.be/… 또는 https://www.youtube.com/watch?v=…" onChange={(e) => set('youtube', e.target.value)} />
          {form.youtube.trim() && !vid && <small className="msg-error">유튜브 영상 주소가 아닙니다.</small>}
        </label>
        {vid && (
          <div className="f-grid2">
            <iframe
              title="유튜브 미리보기"
              src={`https://www.youtube-nocookie.com/embed/${vid}`}
              referrerPolicy="strict-origin-when-cross-origin"
              allow="encrypted-media; picture-in-picture; fullscreen"
              style={{ width: '100%', aspectRatio: '16/9', border: 0, borderRadius: 8 }}
            />
            <div className="f">
              <span>자동 썸네일 (썸네일을 올리지 않으면 이 사진)</span>
              <img src={ytThumb(vid)} alt="" style={{ width: '100%', borderRadius: 8 }} />
            </div>
          </div>
        )}
        <ImageField label="썸네일 올리기 (선택)" value={form.thumbnail} onChange={(v) => set('thumbnail', v)} ctx={ctx} onError={showError} />
        <RelatedField lang={lang} value={form.related} onChange={(v) => set('related', v)} />
        <label className="check">
          <input type="checkbox" checked={form.visible} onChange={(e) => set('visible', e.target.checked)} /> 홈페이지에 노출
        </label>
      </div>

      <div className="ed-card ed-card-flush">
        <div className="f" style={{ padding: '12px 16px 0' }}>
          <span>설명</span>
        </div>
        <RichEditor
          html={body}
          mode={mode}
          onModeChange={setMode}
          onChange={(h) => {
            setBody(h);
            setBodyDirty(true);
          }}
          onImages={onImages}
        />
      </div>

      {isNew ? (
        <div className="ed-card">
          <p className="muted">3D 파일은 사례를 먼저 저장한 뒤 올릴 수 있습니다.</p>
        </div>
      ) : (
        <ViewerCard lang={lang} slug={slug} current={form.viewer} branch={branch} onSaved={onViewerSaved} onExpired={onExpired} />
      )}

      {delStep > 0 && (
        <div className="modal-back" role="dialog" aria-modal="true">
          <div className="modal">
            <p>
              {delStep === 1
                ? `"${form.title}" 사례를 삭제할까요? 다른 언어에 같은 주소 이름 사례가 없으면 3D 파일도 함께 지웁니다.`
                : '정말 삭제합니다. 되돌릴 수 없습니다.'}
            </p>
            <div className="modal-btns">
              <button type="button" className="btn-outline" onClick={() => setDelStep(0)}>
                취소
              </button>
              <button type="button" className="btn-danger" onClick={() => (delStep === 1 ? setDelStep(2) : remove())}>
                {delStep === 1 ? '삭제' : '삭제 확정'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** 관련 시공사례 고르기(같은 언어 시공사례 게시판 검색) → /(en/)board/media/<번호>.html */
function RelatedField({ lang, value, onChange }: { lang: Lang; value: string; onChange: (v: string) => void }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<PostRow[] | null>(null);
  const [err, setErr] = useState('');
  async function search() {
    const r = await api.posts({ lang, board: 'media', page: '1', ...(q.trim() ? { q: q.trim() } : {}) });
    if (!r.ok || !r.data) return setErr(r.error ?? '시공사례를 읽지 못했습니다.');
    setErr('');
    setItems(r.data.items);
  }
  const prefix = lang === 'en' ? '/en/board/media/' : '/board/media/';
  return (
    <div className="f">
      <span>관련 시공사례 (선택)</span>
      {value ? (
        <div className="card-row wrap">
          <a href={`https://hanbitinnotech.com${value}`} target="_blank" rel="noopener noreferrer">
            {value} ↗
          </a>
          <button type="button" className="btn-row" onClick={() => onChange('')}>
            지우기
          </button>
        </div>
      ) : (
        <>
          <div className="card-row wrap">
            <input
              value={q}
              placeholder="현장명으로 검색"
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void search();
                }
              }}
            />
            <button type="button" className="btn-row" onClick={search}>
              찾기
            </button>
          </div>
          {err && <small className="msg-error">{err}</small>}
          {items && (
            <div className="chips" style={{ marginTop: 8 }}>
              {items.length === 0 && <small>찾은 글이 없습니다.</small>}
              {items.map((p) => (
                <button key={p.name} type="button" className="chip" onClick={() => onChange(`${prefix}${p.name}.html`)}>
                  {p.subject || p.title}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** 3D 파일: 브라우저 안에서 변환 → 결과 보고 → 미리보기 → 저장(변환본만 서버로) */
function ViewerCard({
  lang,
  slug,
  current,
  branch,
  onSaved,
  onExpired,
}: {
  lang: Lang;
  slug: string;
  current: string;
  branch: string;
  onSaved: (path: string) => Promise<void>;
  onExpired: () => void;
}) {
  const [res, setRes] = useState<ConvertResult | null>(null);
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [done, setDone] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);

  async function pick(file: File) {
    setRes(null);
    setErr('');
    setDone('');
    setName(file.name);
    if (!/\.html?$/i.test(file.name)) return setErr('HTML 파일(.html)을 골라 주세요.');
    setBusy('변환 중…');
    try {
      let text: string;
      try {
        text = await file.text();
      } catch (e) {
        throw new ConvertError(`[파일 읽기 단계] 파일을 읽지 못했습니다: ${e instanceof Error ? e.message : e}`);
      }
      setRes(await convertSimHtml(text, file.size));
    } catch (e) {
      setErr(e instanceof ConvertError ? e.message : `변환하지 못했습니다: ${e instanceof Error ? e.message : e}`);
    } finally {
      setBusy('');
    }
  }

  // 미리보기 틀(/sim-preview, sandbox)이 준비되면 변환본을 보낸다
  useEffect(() => {
    if (!res) return;
    const on = (e: MessageEvent) => {
      if (e.source === frame.current?.contentWindow && e.data?.simPreviewReady)
        void gzipText(res.pack).then((gz) => frame.current?.contentWindow?.postMessage({ simGz: gz, simLoader: loaderHtml(1, 'preview', gz.length, res.pack.length, res.title) }, '*'));
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, [res]);

  async function save() {
    if (!res) return;
    setBusy('저장 중…');
    setErr('');
    const r = await uploadViewer(lang, slug, res.pack, res.title, setBusy);
    if (r.status === 401) return onExpired();
    if (!r.ok || !r.data) {
      setBusy('');
      return setErr(r.error ?? '저장하지 못했습니다.');
    }
    await onSaved(r.data.path);
    setBusy('');
    setDone(`저장했습니다: ${r.data.path} (꾸러미 ${sizeLabel(r.data.raw)} → 압축 ${sizeLabel(r.data.size)}, 조각 ${r.data.parts}개)`);
    setRes(null);
  }

  return (
    <div className="ed-card">
      <h2 className="doc-card-title">3D 파일 (보기 전용으로 변환해 올림)</h2>
      <p className="muted">
        음영분석 HTML(V7 형식)을 고르면 <b>이 브라우저 안에서</b> 보기 전용본으로 바꿉니다: 왼쪽 정보 패널은 숨기고 3D 화면을 가로 전체로, 모듈 음영 색상은
        항상 켜고 열 때 선택 날짜 음영을 자동 계산합니다. 화면 내용(사진·항공사진·도면 배경·모듈 배치)은 그대로 두고 편집 기능은 뺍니다.
        용량 줄이기: 코드 압축, 사진 WebP(긴 변 2048px), 3D 형상 이진 자료, 화면에서 열 수 없는 자료 제거. 원본 편집용 파일은 서버로 보내지 않습니다.
        저장할 때 압축해 여러 조각으로 나눠 올립니다. 저장 위치: /{viewerFile(slug)}(불러오기 화면) + /{partsDir(slug)}/(압축 조각) (국·영 같은 주소 이름이면 함께 씀)
      </p>
      {current && (
        <p>
          현재 3D 파일:{' '}
          <a href={`https://raw.githubusercontent.com/hanbit595/hopage/${encodeURIComponent(branch)}${current}`} target="_blank" rel="noopener noreferrer">
            {current}
          </a>
        </p>
      )}
      <label className="btn-outline" style={{ display: 'inline-block', cursor: 'pointer' }}>
        {current ? '새 3D 파일로 바꾸기' : '3D 파일 고르기'}
        <input
          type="file"
          accept=".html,.htm,text/html"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void pick(f);
          }}
        />
      </label>
      {busy && <p className="muted">{busy}</p>}
      {err && (
        <div className="notice notice-error" role="alert">
          {name && `${name}: `}
          {err}
        </div>
      )}
      {done && <div className="notice notice-ok">{done}</div>}
      {res && (
        <>
          <div className="notice notice-ok" role="status">
            <b>변환 결과</b> — {name}
            <br />
            내려받는 크기(압축): {sizeLabel(res.steps[0]?.gz || res.before)} → <b>{sizeLabel(res.after)}</b>
            {res.resized > 0 && ` · 사진 ${res.resized}장 WebP`}
            <br />
            단계별: {res.steps.map((s) => `${s.label} ${sizeLabel(s.gz)}`).join(' → ')}
            <br />
            {res.dropped.length > 0 && (
              <>
                화면에서 열 수 없어 뺀 자료: {res.dropped.join(' · ')}
                <br />
              </>
            )}
            숨긴 편집 기능: {res.removed.join(' · ') || '없음'}
            <br />
            남은 기능: {res.kept.join(' · ')}
          </div>
          <iframe
            ref={frame}
            title="3D 미리보기"
            src="/sim-preview"
            sandbox="allow-scripts"
            allow="fullscreen"
            style={{ width: '100%', height: 560, border: '1px solid #d5dbe5', borderRadius: 8, background: '#fff' }}
          />
          <div className="card-row wrap" style={{ marginTop: 8 }}>
            <button type="button" className="btn-outline" onClick={() => void frame.current?.requestFullscreen?.()}>
              전체 화면으로 미리보기
            </button>
            <span className="ed-gap" />
            <button type="button" className="btn-outline" onClick={() => setRes(null)}>
              취소
            </button>
            <button type="button" className="btn-save" disabled={!!busy} onClick={save}>
              변환본 저장
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// ───────────── 공개 설정(언어별 site.yml) ─────────────
export function SimSettings({ lang, onExpired }: P) {
  const doc = useDoc<Record<string, unknown>>('settings', lang, 'site', onExpired);
  const d = doc.data;
  const listPath = pathOf(lang, 'sim');
  if (doc.error) return <p className="msg-error">{doc.error}</p>;
  if (!d) return <div className="loading">불러오는 중…</div>;
  return (
    <DocLayout
      title={`시뮬레이션 설정${lang === 'en' ? ' (영문)' : ''}`}
      group="홍보센터"
      dirty={doc.dirty}
      saving={doc.saving}
      onSave={doc.save}
      msg={doc.msg}
      siteUrl={SITE_SIM[lang]}
      note={
        <>
          <a href={listPath} onClick={linkClick(listPath)}>
            ‹ 사례 목록
          </a>{' '}
          · 공개를 켜고 노출 사례가 1개 이상이면 홈페이지 홍보센터에 시뮬레이션 목록·상세가 생깁니다.
        </>
      }
    >
      <Card title="홈페이지 공개">
        <Switch label={`시뮬레이션 공개${lang === 'en' ? ' (영문 홈페이지)' : ''}`} checked={d.simulation_public === true} onChange={(v) => doc.setData({ ...d, simulation_public: v })} />
      </Card>
      <Card title="소개 문구">
        <Area label="목록 맨 위 소개 문구" rows={4} value={d.simulation_intro ?? ''} onChange={(v) => doc.setData({ ...d, simulation_intro: v })} help="줄바꿈은 그대로 표시됩니다." />
      </Card>
    </DocLayout>
  );
}
