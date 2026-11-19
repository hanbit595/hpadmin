// 관리자 틀: 상단바 + 왼쪽 메뉴(좁은 화면에서는 ☰ 로 여는 서랍) + 본문
import { Suspense, lazy, useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, request, type Summary, type User } from './api';
import { ADMIN_TAIL, BOARDS, DASHBOARD, SITE_URL, editorCan, findItem, label, parsePath, pathOf, saveLang, savedLang, type Lang, type MenuItem } from './nav';
import type { NavGroup, NavItem } from '../shared/menunav';
import { NAME_RE, isBoard } from '../shared/boards';
import BoardList from './pages/BoardList';
// 글쓰기 화면(편집기 포함)은 열 때 따로 불러온다
const PostEditor = lazy(() => import('./pages/PostEditor'));
const CertPage = lazy(() => import('./docs/CertPage'));
const HistoryPage = lazy(() => import('./docs/HistoryPage'));
const HanbitPage = lazy(() => import('./docs/SectionPages').then((m) => ({ default: m.HanbitPage })));
const EsgPage = lazy(() => import('./docs/SectionPages').then((m) => ({ default: m.EsgPage })));
const LocationPage = lazy(() => import('./docs/SectionPages').then((m) => ({ default: m.LocationPage })));
const MenuSettings = lazy(() => import('./docs/SettingsPages').then((m) => ({ default: m.MenuSettings })));
const SiteSettings = lazy(() => import('./docs/SettingsPages').then((m) => ({ default: m.SiteSettings })));
const PopupsSettings = lazy(() => import('./docs/SettingsPages').then((m) => ({ default: m.PopupsSettings })));
const FreeNew = lazy(() => import('./pages/FreePages').then((m) => ({ default: m.FreeNew })));
const FreeEditor = lazy(() => import('./pages/FreePages').then((m) => ({ default: m.FreeEditor })));
const SimList = lazy(() => import('./pages/SimPages').then((m) => ({ default: m.SimList })));
const SimEditor = lazy(() => import('./pages/SimPages').then((m) => ({ default: m.SimEditor })));
const SimSettings = lazy(() => import('./pages/SimPages').then((m) => ({ default: m.SimSettings })));
const InquirySettings = lazy(() => import('./docs/SettingsPages').then((m) => ({ default: m.InquirySettings })));

type DocProps = { lang: Lang; onExpired: () => void; isAdmin: boolean };
/** 회사 페이지·사이트 설정 화면(메뉴 키 → 화면). key 로 언어가 바뀌면 새로 읽는다 */
const DOC_PAGES: Record<string, (p: DocProps) => ReactNode> = {
  cert: (p) => <CertPage key={p.lang} lang={p.lang} onExpired={p.onExpired} />,
  history: (p) => <HistoryPage key={p.lang} lang={p.lang} onExpired={p.onExpired} />,
  hanbit: (p) => <HanbitPage key={p.lang} lang={p.lang} onExpired={p.onExpired} />,
  esg: (p) => <EsgPage key={p.lang} lang={p.lang} onExpired={p.onExpired} />,
  location: (p) => <LocationPage key={p.lang} lang={p.lang} onExpired={p.onExpired} isAdmin={p.isAdmin} />,
  // 사이트 설정(관리자만: 편집자는 위에서 "관리자만" 안내로 막힘)
  menu: (p) => <MenuSettings key={p.lang} lang={p.lang} onExpired={p.onExpired} />,
  site: (p) => <SiteSettings key={p.lang} lang={p.lang} onExpired={p.onExpired} />,
  popups: (p) => <PopupsSettings key={p.lang} lang={p.lang} onExpired={p.onExpired} />,
};

type NavState = { lang: Lang; groups?: NavGroup[]; error?: string };

/** 문의함 위 탭: 문의함 | 문의 설정(관리자 전용 화면 안) */
function InquiryTabs({ lang, settings }: { lang: Lang; settings?: boolean }) {
  const tabs = [
    { to: pathOf(lang, 'inquiries'), name: '문의함', on: !settings },
    { to: pathOf(lang, 'inquiries/settings'), name: '문의 설정', on: !!settings },
  ];
  return (
    <div className="chips" role="tablist" aria-label="문의" style={{ marginBottom: 12 }}>
      {tabs.map((t) => (
        <a key={t.to} role="tab" aria-selected={t.on} className={`chip${t.on ? ' on' : ''}`} href={t.to} onClick={linkClick(t.to)}>
          {t.name}
        </a>
      ))}
    </div>
  );
}

/** 왼쪽 메뉴 항목 하나(홈페이지 menu.yml 소분류). 외부 링크는 ↗ + 새 창, 숨김은 회색 + "숨김" */
function MenuLink({ it, lang, active, extra, onGo }: { it: NavItem; lang: Lang; active: boolean; extra?: ReactNode; onGo: () => void }) {
  const hide = it.hidden ? <span className="nav-hide">숨김</span> : null;
  const cls = `nav-item${active ? ' active' : ''}${it.hidden ? ' nav-hidden' : ''}`;
  if (it.kind === 'external')
    return (
      <a className={cls} href={it.link} target="_blank" rel="noopener noreferrer" title="새 창으로 열림(관리 화면 없음)">
        <span>
          {it.label} <span className="nav-ext">↗</span>
        </span>
        {hide}
      </a>
    );
  if (!it.to)
    return (
      <span className={cls} title={`편집 화면을 연결할 수 없는 주소: ${it.link}`}>
        <span>{it.label}</span>
        <span className="nav-hide">연결 없음</span>
      </span>
    );
  const to = pathOf(lang, it.to);
  return (
    <a className={cls} href={to} aria-current={active ? 'page' : undefined} onClick={linkClick(to, onGo)} title={it.link}>
      <span>{it.label}</span>
      {extra}
      {hide}
    </a>
  );
}
import DeployToast from './DeployToast';
import { Account, AuditLog, Users } from './pages/AccountPages';
import Dashboard from './pages/Dashboard';
import Inquiries from './pages/Inquiries';

const FaqPage = lazy(() => import('./docs/FaqPage'));
import Placeholder from './pages/Placeholder';
import { linkClick, navigate, usePathname } from './router';

const ROLE_KO = { admin: '관리자', editor: '편집자' } as const;

export type SummaryState = { loading: boolean; data?: Summary; error?: string };

function LangSwitch({ lang, current }: { lang: Lang; current: string }) {
  return (
    <div className="lang-switch" role="group" aria-label="관리 언어">
      {(['ko', 'en'] as const).map((l) => (
        <button
          key={l}
          type="button"
          className={l === lang ? 'on' : ''}
          aria-pressed={l === lang}
          onClick={() => navigate(pathOf(l, current))}
        >
          {l === 'ko' ? '국문 관리' : '영문 관리'}
        </button>
      ))}
    </div>
  );
}

export default function Shell({
  user,
  onLogout,
  onExpired,
  onUserChange,
}: {
  user: User;
  onLogout: () => void;
  onExpired: () => void;
  onUserChange: (u: User) => void;
}) {
  const pathname = usePathname();
  const parsed = parsePath(pathname);
  const [drawer, setDrawer] = useState(false);
  const [summary, setSummary] = useState<SummaryState>({ loading: true });

  // 언어 없는 주소(/ 등)는 기억한 언어의 대시보드로
  const lang: Lang = parsed?.lang ?? savedLang();
  const fullKey = parsed?.key ?? '';
  // 게시판은 /{lang}/{게시판}/{글} 처럼 아래 주소가 있다
  const [key, sub] = fullKey.split(/\/(.*)/s) as [string, string | undefined];
  const valid = parsed !== null;

  useEffect(() => {
    if (!valid) navigate(pathOf(savedLang(), ''), true);
    else saveLang(lang);
  }, [valid, lang]);

  useEffect(() => {
    let alive = true;
    setSummary((s) => ({ ...s, loading: true, error: undefined }));
    api.summary(lang).then((r) => {
      if (!alive) return;
      if (r.status === 401) return onExpired();
      setSummary(r.ok && r.data ? { loading: false, data: r.data } : { loading: false, error: r.error });
    });
    return () => {
      alive = false;
    };
  }, [lang, onExpired]);

  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawer]);

  const isAdmin = user.role === 'admin';
  const found = findItem(key);
  const counts = summary.data?.counts[lang];

  // 문의함 신규 건수(메뉴 배지·대시보드). 화면을 옮길 때마다 다시 센다
  const [newInq, setNewInq] = useState(0);
  useEffect(() => {
    if (!isAdmin) return; // 문의함은 관리자 전용
    request<{ counts: Record<string, number> }>('GET', '/api/inquiries?status=new&page=1').then((r) => r.ok && r.data && setNewInq(r.data.counts.new ?? 0));
  }, [pathname, isAdmin]);

  // 왼쪽 메뉴(관리자): 홈페이지 menu.yml. 화면을 옮길 때·공개/숨김을 바꾼 뒤 다시 읽는다(이름 변경·새 페이지 자동 반영)
  const [nav, setNav] = useState<NavState | null>(null);
  const [navTick, setNavTick] = useState(0);
  const refreshNav = useCallback(() => setNavTick((n) => n + 1), []);
  useEffect(() => {
    if (!isAdmin) return;
    let alive = true;
    request<{ groups: NavGroup[] }>('GET', `/api/nav/${lang}`).then((r) => {
      if (!alive) return;
      if (r.status === 401) return onExpired();
      setNav(r.ok && r.data ? { lang, groups: r.data.groups } : { lang, error: r.error ?? '홈페이지 메뉴를 읽지 못했습니다.' });
    });
    return () => {
      alive = false;
    };
  }, [isAdmin, lang, key, navTick, onExpired]);
  const navGroups = nav?.lang === lang ? nav.groups : undefined;
  const freeGroup = key === 'free' && sub ? navGroups?.find((g) => g.items.some((i) => i.to === `free/${sub}`))?.label : undefined;
  // 지금 화면이 이 메뉴 항목인지(게시판 글·시뮬레이션 사례·문의 설정처럼 아래 주소 포함)
  const isActive = (to: string) => fullKey === to || (!to.includes('/') && key === to);

  /** 고정 메뉴 묶음(대시보드·게시판·관리). 편집자는 쓸 수 있는 화면만 */
  const staticGroup = (g: { title: string; items: MenuItem[] }) => {
    const items = g.items.filter((i) => isAdmin || editorCan(i.key));
    if (!items.length) return null;
    return (
      <div className="nav-group" key={g.title || 'top'}>
        {g.title && <div className="nav-title">{g.title}</div>}
        {items.map((item) => {
          const to = pathOf(lang, item.key);
          const n = item.count ? counts?.[item.count] : undefined;
          const on = item.key === '' ? key === '' : isActive(item.key);
          return (
            <a
              key={item.key}
              className={`nav-item${on ? ' active' : ''}`}
              href={to}
              aria-current={on ? 'page' : undefined}
              onClick={linkClick(to, () => setDrawer(false))}
            >
              <span>{label(item, lang)}</span>
              {item.count && item.count !== 'cert' && <span className="count">{n ?? '·'}</span>}
            </a>
          );
        })}
      </div>
    );
  };

  useEffect(() => {
    const name = key === '' ? '대시보드' : found ? found.item.ko : '없는 화면';
    document.title = `${name} · ${lang === 'en' ? '영문' : '국문'} | 한빛이노텍 관리자`;
  }, [key, found, lang]);

  let page;
  if (key === '')
    page = (
      <>
        {newInq > 0 && (
          <a className="notice notice-lock inq-banner" href={pathOf(lang, 'inquiries')} onClick={linkClick(pathOf(lang, 'inquiries'))}>
            새 견적문의 <b>{newInq}건</b>이 있습니다 → 문의함에서 확인
          </a>
        )}
        <Dashboard user={user} lang={lang} summary={summary} onExpired={onExpired} />
      </>
    );
  else if (!isAdmin && !editorCan(key))
    page = <Placeholder title={found ? label(found.item, lang) : '관리자 화면'} message="관리자만 사용할 수 있는 화면입니다." lang={lang} denied />;
  else if (key === 'free' && sub)
    page = (
      <Suspense fallback={<div className="loading">불러오는 중…</div>}>
        <FreeEditor key={`${lang}/${sub}`} lang={lang} name={sub} group={freeGroup} onExpired={onExpired} onChanged={refreshNav} />
      </Suspense>
    );
  else if (key === 'newpage' && sub && /^\d{1,2}$/.test(sub))
    page = (
      <Suspense fallback={<div className="loading">불러오는 중…</div>}>
        <FreeNew key={`${lang}/${sub}`} lang={lang} group={Number(sub)} onExpired={onExpired} onChanged={refreshNav} />
      </Suspense>
    );
  else if (key === 'inquiries' && sub === 'settings')
    page = (
      <>
        <InquiryTabs lang={lang} settings />
        <Suspense fallback={<div className="loading">불러오는 중…</div>}>
          <InquirySettings onExpired={onExpired} />
        </Suspense>
      </>
    );
  else if (key === 'sim')
    page = (
      <Suspense fallback={<div className="loading">불러오는 중…</div>}>
        {sub === 'settings' ? (
          <SimSettings key={lang} lang={lang} onExpired={onExpired} />
        ) : sub ? (
          <SimEditor key={`${lang}/${sub}`} lang={lang} slug={sub} onExpired={onExpired} />
        ) : (
          <SimList key={lang} lang={lang} onExpired={onExpired} />
        )}
      </Suspense>
    );
  else if (!found || (sub && !isBoard(key) && key !== 'inquiries') || key === 'free' || key === 'newpage')
    page = <Placeholder title="없는 화면" message="주소가 올바르지 않습니다. 왼쪽 메뉴에서 선택해 주세요." lang={lang} />;
  else if (found.group.adminOnly && !isAdmin)
    page = <Placeholder title={label(found.item, lang)} message="관리자만 사용할 수 있는 화면입니다." lang={lang} denied />;
  else if (isBoard(key) && !sub) page = <BoardList key={`${lang}/${key}`} lang={lang} board={key} onExpired={onExpired} />;
  else if (isBoard(key) && sub && (sub === 'new' || NAME_RE.test(sub)))
    page = (
      <Suspense fallback={<div className="loading">편집기를 불러오는 중…</div>}>
        <PostEditor key={`${lang}/${key}/${sub}`} lang={lang} board={key} name={sub} onExpired={onExpired} />
      </Suspense>
    );
  else if (isBoard(key))
    page = <Placeholder title="없는 글" message="글 주소가 올바르지 않습니다. 목록에서 선택해 주세요." lang={lang} />;
  else if (key === 'inquiries')
    page = (
      <>
        {!sub && <InquiryTabs lang={lang} />}
        <Inquiries key={sub ?? 'list'} lang={lang} id={sub} isAdmin={isAdmin} onExpired={onExpired} />
      </>
    );
  else if (key === 'users' && !sub) page = <Users onExpired={onExpired} />;
  else if (key === 'audit' && !sub) page = <AuditLog onExpired={onExpired} />;
  else if (key === 'account' && !sub) page = <Account user={user} onRenamed={(n) => onUserChange({ ...user, displayName: n })} />;
  else if (key === 'faq' && !sub)
    page = (
      <Suspense fallback={<div className="loading">불러오는 중…</div>}>
        <FaqPage key={lang} lang={lang} onExpired={onExpired} />
      </Suspense>
    );
  else if (DOC_PAGES[key] && !sub)
    page = (
      <Suspense fallback={<div className="loading">불러오는 중…</div>}>
        {DOC_PAGES[key]({ lang, onExpired, isAdmin })}
      </Suspense>
    );
  else
    page = (
      <Placeholder
        title={label(found.item, lang)}
        group={found.group.title}
        message={`${found.item.stage} 단계에서 만들 화면입니다. 지금은 준비 중입니다.`}
        lang={lang}
      />
    );

  return (
    <div className="layout">
      <header className="topbar">
        <button className="menu-btn" type="button" aria-label="메뉴 열기" aria-expanded={drawer} onClick={() => setDrawer(true)}>
          ☰
        </button>
        <a className="topbar-brand" href={pathOf(lang, '')} onClick={linkClick(pathOf(lang, ''))}>
          HANBIT Innotech <span>홈페이지 관리자</span>
        </a>
        <div className="topbar-wide">
          <LangSwitch lang={lang} current={key} />
        </div>
        <div className="topbar-right">
          <a className="topbar-link topbar-wide" href={SITE_URL[lang]} target="_blank" rel="noopener noreferrer">
            홈페이지 보기 ↗
          </a>
          <span className="topbar-user topbar-wide">
            <span className="topbar-name">{user.displayName}</span>
            <span className="role">{ROLE_KO[user.role]}</span>
          </span>
          <button className="btn-ghost" type="button" onClick={onLogout}>
            로그아웃
          </button>
        </div>
      </header>

      <div className="body">
        {drawer && <div className="backdrop" onClick={() => setDrawer(false)} />}
        <nav className={`sidebar${drawer ? ' open' : ''}`} aria-label="관리 메뉴">
          <div className="drawer-head">
            <div className="drawer-user">
              <strong>{user.displayName}</strong> <span className="role role-light">{ROLE_KO[user.role]}</span>
            </div>
            <LangSwitch lang={lang} current={key} />
            <a className="drawer-link" href={SITE_URL[lang]} target="_blank" rel="noopener noreferrer">
              홈페이지 보기 ↗
            </a>
          </div>
          {staticGroup(DASHBOARD)}
          {!isAdmin && staticGroup(BOARDS)}
          {isAdmin && !navGroups && (
            <>
              <div className="nav-warn">{nav?.lang === lang && nav.error ? `${nav.error} 게시판만 표시합니다.` : '홈페이지 메뉴 불러오는 중…'}</div>
              {staticGroup(BOARDS)}
            </>
          )}
          {isAdmin &&
            navGroups?.map((g) => (
              <div className="nav-group" key={g.index}>
                <div className="nav-title">
                  {g.label} {g.hidden && <span className="nav-hide">숨김</span>}
                </div>
                {g.items.map((it, ii) => {
                  const n = it.kind === 'board' && it.to ? counts?.[it.to as 'notice' | 'media' | 'library'] : undefined;
                  const extra =
                    it.kind === 'board' ? (
                      <span className="count">{n ?? '·'}</span>
                    ) : it.kind === 'inquiry' && newInq > 0 ? (
                      <span className="count count-new">신규 {newInq}</span>
                    ) : undefined;
                  return <MenuLink key={ii} it={it} lang={lang} active={!!it.to && isActive(it.to)} extra={extra} onGo={() => setDrawer(false)} />;
                })}
                <a className="nav-add" href={pathOf(lang, `newpage/${g.index}`)} onClick={linkClick(pathOf(lang, `newpage/${g.index}`), () => setDrawer(false))}>
                  + 새 페이지
                </a>
              </div>
            ))}
          {staticGroup(ADMIN_TAIL)}
        </nav>

        <main className="content">{page}</main>
        <DeployToast />
      </div>
    </div>
  );
}
