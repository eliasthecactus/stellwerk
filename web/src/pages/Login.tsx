import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { ShieldCheck } from 'lucide-react';
import { api, errorText } from '../api';
import { t } from '../i18n';
import type { AuthConfig } from '../App';
import { Button, FormRow } from '../components/ui';

export function Login({ cfg }: { cfg: AuthConfig }) {
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(params.get('error') || '');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await api('/api/auth/login', { body: { email, password } }); window.location.href = '/'; }
    catch (err) { setError(errorText(err)); setBusy(false); }
  };
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-50 via-zinc-50 to-zinc-100 p-4 dark:from-zinc-950 dark:via-zinc-950 dark:to-brand-900/30">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <span className="mb-3 flex size-12 items-center justify-center rounded-2xl bg-brand-600 text-white shadow-lg shadow-brand-600/30"><ShieldCheck className="size-7" /></span>
          <h1 className="text-xl font-semibold tracking-tight">{cfg.orgName || 'Stellwerk'}</h1>
          <p className="mt-1 text-sm text-zinc-500">{t('Sign in to the information security management system.')}</p>
        </div>
        <div className="card space-y-4 p-6 shadow-lg">
          {error && <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-400">{error}</div>}
          {cfg.oidc.enabled && <Button variant={cfg.localEnabled ? 'secondary' : 'primary'} className="w-full" onClick={() => { window.location.href = '/api/auth/oidc/login'; }}>{cfg.oidc.buttonLabel}</Button>}
          {cfg.oidc.enabled && cfg.localEnabled && <div className="flex items-center gap-3 text-xs text-zinc-400"><span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />{t('or')}<span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" /></div>}
          {cfg.localEnabled && (
            <form onSubmit={submit} className="space-y-4">
              <FormRow label={t('Email')}><input className="input" type="email" autoComplete="username" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} /></FormRow>
              <FormRow label={t('Password')}><input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></FormRow>
              <Button variant="primary" type="submit" className="w-full" loading={busy}>{t('Sign in')}</Button>
            </form>
          )}
        </div>
        <p className="mt-4 text-center text-xs text-zinc-400">Stellwerk v{cfg.version}</p>
      </div>
    </div>
  );
}
