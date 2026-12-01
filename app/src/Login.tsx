import { useEffect, useState, type FormEvent } from 'react';
import { api, type User } from './api';

// 로그인 단계(S3): 비밀번호 → (관리자) OTP 등록 또는 OTP 입력 → (등록 직후) 복구 코드 안내
type Step =
  | { kind: 'password' }
  | { kind: 'otp' }
  | { kind: 'enroll'; secret: string; otpauth: string }
  | { kind: 'recovery'; user: User; codes: string[] }
  | { kind: 'recoveryUsed'; user: User; left: number };

function groupKey(s: string): string {
  return s.replace(/(.{4})/g, '$1 ').trim();
}

export default function Login({ onLogin }: { onLogin: (u: User) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [saved, setSaved] = useState(false);
  const [step, setStep] = useState<Step>({ kind: 'password' });
  const [error, setError] = useState('');
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());

  // 잠금 중이면 남은 시간을 1초마다 다시 계산
  useEffect(() => {
    if (!lockedUntil) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [lockedUntil]);

  const lockRemain = lockedUntil ? lockedUntil - now : 0;
  const locked = lockRemain > 0;

  function backToPassword(msg: string) {
    setStep({ kind: 'password' });
    setCode('');
    setUseRecovery(false);
    setError(msg);
  }

  async function submitPassword(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!username.trim() || !password) {
      setError('아이디와 비밀번호를 입력해 주세요.');
      return;
    }
    setBusy(true);
    setError('');
    const r = await api.login(username.trim(), password, remember);
    setBusy(false);
    setPassword('');
    if (r.ok && r.data) {
      if (r.data.user) return onLogin(r.data.user);
      setCode('');
      if (r.data.mfa === 'enroll' && r.data.secret && r.data.otpauth) return setStep({ kind: 'enroll', secret: r.data.secret, otpauth: r.data.otpauth });
      return setStep({ kind: 'otp' });
    }
    setLockedUntil(r.lockedUntil ?? null);
    setNow(Date.now());
    setError(r.error ?? '로그인하지 못했습니다.');
  }

  async function submitCode(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const c = code.trim();
    if (!c) return setError(useRecovery ? '복구 코드를 입력해 주세요.' : 'OTP 6자리를 입력해 주세요.');
    setBusy(true);
    setError('');
    const r = await api.mfa(c);
    setBusy(false);
    setCode('');
    if (r.ok && r.data) {
      if (r.data.recoveryCodes?.length) return setStep({ kind: 'recovery', user: r.data.user, codes: r.data.recoveryCodes });
      if (typeof r.data.recoveryLeft === 'number') return setStep({ kind: 'recoveryUsed', user: r.data.user, left: r.data.recoveryLeft });
      return onLogin(r.data.user);
    }
    if (r.lockedUntil) {
      setLockedUntil(r.lockedUntil);
      setNow(Date.now());
    }
    if (r.restart || r.lockedUntil) return backToPassword(r.error ?? '처음부터 다시 로그인해 주세요.');
    setError(r.error ?? '확인하지 못했습니다.');
  }

  const mm = Math.floor(lockRemain / 60000);
  const ss = Math.floor((lockRemain % 60000) / 1000);
  const errorBox = locked ? (
    <div className="notice notice-lock" role="alert">
      <strong>로그인이 잠겨 있습니다.</strong>
      <br />
      비밀번호 또는 OTP 를 5회 잘못 입력하여 10분 동안 로그인할 수 없습니다.
      <br />
      남은 시간: {mm}분 {String(ss).padStart(2, '0')}초
    </div>
  ) : (
    error && (
      <div className="notice notice-error" role="alert">
        {error}
      </div>
    )
  );
  const head = (
    <>
      <div className="login-brand">HANBIT Innotech</div>
      <h1 className="login-title">홈페이지 관리자</h1>
    </>
  );

  if (step.kind === 'recovery') {
    return (
      <main className="login-page">
        <div className="login-card">
          {head}
          <p className="login-step">OTP 등록을 마쳤습니다.</p>
          <div className="notice notice-lock">
            <strong>복구 코드 10개를 지금 적어 두세요.</strong>
            <br />
            휴대폰을 잃어버렸을 때 OTP 대신 한 번씩 쓸 수 있습니다. <b>이 화면을 닫으면 다시 볼 수 없습니다.</b>
          </div>
          <ol className="recovery-list">
            {step.codes.map((c) => (
              <li key={c}>
                <code>{c}</code>
              </li>
            ))}
          </ol>
          <button type="button" className="btn-row" onClick={() => void navigator.clipboard?.writeText(step.codes.join('\n'))}>
            복구 코드 복사
          </button>
          <label className="check">
            <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
            <span>안전한 곳(종이·개인 메모)에 적어 두었습니다</span>
          </label>
          <button className="btn-primary" type="button" disabled={!saved} onClick={() => onLogin(step.user)}>
            관리자 화면으로
          </button>
        </div>
      </main>
    );
  }

  if (step.kind === 'recoveryUsed') {
    return (
      <main className="login-page">
        <div className="login-card">
          {head}
          <div className="notice notice-lock">
            <strong>복구 코드로 로그인했습니다.</strong> 남은 복구 코드: {step.left}개
            <br />
            휴대폰을 잃어버렸거나 바꿨다면 <b>직원 계정 화면에서 내 줄의 "OTP 다시 등록"</b>으로 새 휴대폰을 등록하세요.
          </div>
          <button className="btn-primary" type="button" onClick={() => onLogin(step.user)}>
            계속
          </button>
        </div>
      </main>
    );
  }

  if (step.kind === 'otp' || step.kind === 'enroll') {
    const enroll = step.kind === 'enroll';
    return (
      <main className="login-page">
        <form className="login-card" onSubmit={submitCode} noValidate>
          {head}
          {enroll ? (
            <div className="login-step">
              <strong>관리자 계정은 2단계 인증(OTP)이 필요합니다.</strong> 처음 한 번만 등록합니다.
              <ol className="otp-guide">
                <li>휴대폰에 인증 앱을 설치합니다(Google Authenticator 또는 Microsoft Authenticator).</li>
                <li>
                  앱에서 <b>+ → 설정 키 입력</b>을 누르고 아래처럼 넣습니다.
                  <br />
                  계정 이름: <code>HANBIT Admin</code>, 키 종류: <b>시간 기준</b>
                  <br />
                  키: <code className="otp-key">{groupKey(step.secret)}</code>
                </li>
                <li>앱에 나온 6자리 숫자를 아래에 입력합니다.</li>
              </ol>
              <a className="login-help" href={step.otpauth}>
                지금 이 휴대폰으로 보고 있다면 여기를 눌러 앱에 바로 추가
              </a>
            </div>
          ) : (
            <p className="login-step">휴대폰 인증 앱(HANBIT Admin)의 6자리 숫자를 입력하세요.</p>
          )}
          <label className="field">
            <span>{useRecovery ? '복구 코드 (XXXX-XXXX)' : 'OTP 6자리'}</span>
            <input
              type="text"
              inputMode={useRecovery ? 'text' : 'numeric'}
              autoComplete="one-time-code"
              autoCapitalize="characters"
              spellCheck={false}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              maxLength={useRecovery ? 12 : 6}
              autoFocus
            />
          </label>
          {errorBox}
          <button className="btn-primary" type="submit" disabled={busy || locked}>
            {busy ? '확인 중...' : enroll ? '등록하고 로그인' : '확인'}
          </button>
          {!enroll && (
            <button
              type="button"
              className="btn-link"
              onClick={() => {
                setUseRecovery(!useRecovery);
                setCode('');
                setError('');
              }}
            >
              {useRecovery ? 'OTP 6자리로 입력' : '휴대폰이 없나요? 복구 코드로 로그인'}
            </button>
          )}
          <button type="button" className="btn-link" onClick={() => backToPassword('')}>
            처음으로
          </button>
        </form>
      </main>
    );
  }

  return (
    <main className="login-page">
      <form className="login-card" onSubmit={submitPassword} noValidate>
        {head}
        <label className="field">
          <span>아이디</span>
          <input
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            maxLength={64}
            autoFocus
          />
        </label>
        <label className="field">
          <span>비밀번호</span>
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} maxLength={256} />
        </label>
        <label className="check">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          <span>로그인 유지 (14일)</span>
        </label>
        {errorBox}
        <button className="btn-primary" type="submit" disabled={busy || locked}>
          {busy ? '확인 중...' : '로그인'}
        </button>
        <p className="login-help">공용 컴퓨터에서는 "로그인 유지"를 체크하지 마세요.</p>
      </form>
    </main>
  );
}
