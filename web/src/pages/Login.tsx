import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Logo, productName } from '../branding';
import { ApiError, api, errorText, safeNext } from '../api';
import { t } from '../i18n';
import type { AuthConfig } from '../App';
import { Button, FormRow } from '../components/ui';

/**
 * Email first: the server says whether this address signs in with a password or through single sign-on. The
 * emergency administrator always gets the password field, so it works when the identity provider does not.
 */
export function Login({ cfg }: { cfg: AuthConfig }) {
  const [params] = useSearchParams();
  const [email, setEmail] = useState(params.get('email') || '');
  const [password, setPassword] = useState('');
  const [step, setStep] = useState<'email' | 'password' | 'code' | 'redirect'>('email');
  const [code, setCode] = useState('');
  const [error, setError] = useState(params.get('error') || '');
  const [busy, setBusy] = useState(false);
  const target = safeNext(params.get('next'));
  const sso = (hint?: string) => {
    setStep('redirect');
    const q = new URLSearchParams();
    if (hint) q.set('login_hint', hint);
    if (target !== '/') q.set('next', target);
    window.location.href = '/api/auth/oidc/login' + (q.size ? `?${q}` : '');
  };
  const next = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api<{ method: 'password' | 'sso' }>('/api/auth/discover', { body: { email } });
      if (r.method === 'sso') return sso(email.trim());
      setStep('password');
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(false);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/api/auth/login', { body: { email, password, code: step === 'code' ? code : undefined } });
      window.location.href = target;
    } catch (err) {
      // The password was right and the account has a second factor: ask for the code, without an error the first time.
      const wantsCode = err instanceof ApiError && err.data?.details?.totp === true;
      setError(wantsCode && step !== 'code' ? '' : errorText(err));
      if (wantsCode) {
        setStep('code');
        setCode('');
      }
      setBusy(false);
    }
  };
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-50 via-zinc-50 to-zinc-100 p-4 dark:from-zinc-950 dark:via-zinc-950 dark:to-brand-900/30">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <span className="mb-3">
            <Logo branding={cfg.branding} size={48} />
          </span>
          <h1 className="text-xl font-semibold tracking-tight">{cfg.orgName || productName(cfg.branding)}</h1>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            {t('Sign in to the information security management system.')}
          </p>
        </div>
        <div className="card space-y-4 p-6 shadow-lg">
          {error && (
            <div
              role="alert"
              className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-400"
            >
              {t(error)}
            </div>
          )}
          {step === 'email' && (
            <>
              <form onSubmit={next} className="space-y-4">
                <FormRow label={t('Email')}>
                  <input
                    className="input"
                    type="email"
                    name="username"
                    autoComplete="username"
                    required
                    autoFocus
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </FormRow>
                <Button variant="primary" type="submit" className="w-full" loading={busy}>
                  {t('Continue')}
                </Button>
              </form>
              {cfg.oidc.enabled && (
                <>
                  <div className="flex items-center gap-3 text-xs text-zinc-500 dark:text-zinc-400">
                    <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
                    {t('or')}
                    <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
                  </div>
                  <Button className="w-full" onClick={() => sso()}>
                    {cfg.oidc.buttonLabel}
                  </Button>
                </>
              )}
            </>
          )}
          {step === 'password' && (
            <form onSubmit={submit} className="space-y-4">
              <div className="flex items-center justify-between gap-2 rounded-lg bg-zinc-50 px-3 py-2 text-sm dark:bg-zinc-800/60">
                <span className="truncate">{email}</span>
                <button
                  type="button"
                  className="shrink-0 text-xs font-medium text-brand-600 hover:underline dark:text-brand-400"
                  onClick={() => {
                    setStep('email');
                    setPassword('');
                    setError('');
                  }}
                >
                  {t('Change')}
                </button>
              </div>
              <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
              <FormRow label={t('Password')}>
                <input
                  className="input"
                  type="password"
                  autoComplete="current-password"
                  required
                  autoFocus
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </FormRow>
              <Button variant="primary" type="submit" className="w-full" loading={busy}>
                {t('Sign in')}
              </Button>
            </form>
          )}
          {step === 'code' && (
            <form onSubmit={submit} className="space-y-4">
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                {t('Enter the 6-digit code from your authenticator app, or one of your recovery codes.')}
              </p>
              <FormRow label={t('Code')}>
                <input
                  className="input text-center font-mono tracking-widest"
                  inputMode="text"
                  autoComplete="one-time-code"
                  required
                  autoFocus
                  maxLength={12}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </FormRow>
              <Button variant="primary" type="submit" className="w-full" loading={busy}>
                {t('Sign in')}
              </Button>
              <button
                type="button"
                className="w-full text-center text-xs text-zinc-500 hover:underline dark:text-zinc-400"
                onClick={() => {
                  setStep('email');
                  setPassword('');
                  setCode('');
                  setError('');
                }}
              >
                {t('Back')}
              </button>
            </form>
          )}
          {step === 'redirect' && (
            <p className="py-2 text-center text-sm text-zinc-500 dark:text-zinc-400">
              {t('Taking you to single sign-on…')}
            </p>
          )}
        </div>
        <p className="mt-4 text-center text-xs text-zinc-500 dark:text-zinc-400">
          {productName(cfg.branding)} v{cfg.version}
        </p>
      </div>
    </div>
  );
}
