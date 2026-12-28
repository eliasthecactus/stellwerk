import { Link } from 'react-router';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import qrcode from 'qrcode-generator';
import { api } from '../api';
import type { PersonalToken } from '../../../server/src/shared';
import { t, fmtDateTime } from '../i18n';
import { useApp } from '../app-context';
import { productName } from '../branding';
import { Badge, Button, Card, CopyField, FormRow, Modal, PageHeader, Toggle, cx, useToast } from '../components/ui';
import { MyTrainingRecord } from './Campaigns';

function Tokens() {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const [fresh, setFresh] = useState('');
  const tokens = useQuery({ queryKey: ['tokens'], queryFn: () => api<PersonalToken[]>('/api/me/tokens') });
  const create = useMutation({
    mutationFn: () => api<{ token: string }>('/api/me/tokens', { body: { name } }),
    onSuccess: (r) => {
      setFresh(r.token);
      setName('');
      void qc.invalidateQueries({ queryKey: ['tokens'] });
    },
    onError: toast.error,
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/api/me/tokens/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tokens'] }),
    onError: toast.error,
  });
  return (
    <Card title={t('API tokens')}>
      <p className="mb-4 text-sm text-zinc-500 dark:text-zinc-400">
        A token acts with your permissions, for the REST API and for MCP clients. Treat it like a password.
      </p>
      <form
        className="mb-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) create.mutate();
        }}
      >
        <input
          className="input"
          placeholder={t('Name')}
          aria-label={t('Name')}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button
          type="submit"
          variant="primary"
          icon={<Plus className="size-4" />}
          loading={create.isPending}
          disabled={!name.trim()}
        >
          {t('Create token')}
        </Button>
      </form>
      <ul className="divide-y rounded-lg border">
        {(tokens.data || []).map((tk) => (
          <li key={tk.id} className="flex items-center gap-3 px-3 py-2 text-sm">
            <span className="flex-1">
              {tk.name} <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">{tk.prefix}…</span>
            </span>
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              {tk.last_used_at ? fmtDateTime(tk.last_used_at) : t('Never')}
            </span>
            <button
              aria-label={t('Revoke')}
              className="rounded p-1 text-zinc-400 hover:text-red-600"
              onClick={() => revoke.mutate(tk.id)}
            >
              <Trash2 className="size-4" />
            </button>
          </li>
        ))}
        {!tokens.data?.length && <li className="px-3 py-2 text-sm text-zinc-500 dark:text-zinc-400">—</li>}
      </ul>
      {fresh && (
        <Modal
          title={t('API tokens')}
          onClose={() => setFresh('')}
          footer={
            <Button variant="primary" onClick={() => setFresh('')}>
              {t('Close')}
            </Button>
          }
        >
          <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
            {t('Copy the token now. It is not shown again.')}
          </p>
          <CopyField label={t('Token')} value={fresh} />
        </Modal>
      )}
    </Card>
  );
}

/** Second factor for password sign-in: set up with an authenticator app, confirm with a code, keep the recovery codes. */
function SecondFactor() {
  const { me } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [removing, setRemoving] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['me'] });
  const start = useMutation({
    mutationFn: () => api<{ secret: string; uri: string }>('/api/me/totp/setup', { body: { password } }),
    onSuccess: (r) => {
      setSetup(r);
      setPassword('');
      setCode('');
    },
    onError: toast.error,
  });
  const enable = useMutation({
    mutationFn: () => api<{ recoveryCodes: string[] }>('/api/me/totp/enable', { body: { code } }),
    onSuccess: (r) => {
      setSetup(null);
      setCode('');
      setCodes(r.recoveryCodes);
      void refresh();
    },
    onError: toast.error,
  });
  const disable = useMutation({
    mutationFn: () => api('/api/me/totp/disable', { body: { password, code } }),
    onSuccess: () => {
      setRemoving(false);
      setPassword('');
      setCode('');
      void refresh();
      toast.ok(t('Saved'));
    },
    onError: toast.error,
  });
  const qr = (uri: string) => {
    const q = qrcode(0, 'M');
    q.addData(uri);
    q.make();
    return q.createDataURL(4, 8);
  };
  if (!me.hasPassword) return null;
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          {t('Second factor')}
          {me.totpEnabled && <Badge color="green">{t('On')}</Badge>}
        </span>
      }
    >
      {me.totpEnabled ? (
        <div className="space-y-3 text-sm">
          <p className="flex items-start gap-2 text-zinc-600 dark:text-zinc-400">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-500" />
            {t('Signing in with your password also asks for a code from your authenticator app.')}{' '}
            {me.recoveryCodesLeft} {t('recovery codes left.')}
          </p>
          {!removing ? (
            <Button onClick={() => setRemoving(true)}>{t('Remove second factor')}</Button>
          ) : (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                disable.mutate();
              }}
            >
              <FormRow label={t('Current password')}>
                <input
                  className="input"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </FormRow>
              <FormRow label={t('Code')}>
                <input
                  className="input font-mono"
                  autoComplete="one-time-code"
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </FormRow>
              <div className="flex gap-2">
                <Button type="submit" variant="danger" loading={disable.isPending}>
                  {t('Remove second factor')}
                </Button>
                <Button onClick={() => setRemoving(false)}>{t('Cancel')}</Button>
              </div>
            </form>
          )}
        </div>
      ) : (
        <form
          className="space-y-3 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            start.mutate();
          }}
        >
          <p className="text-zinc-600 dark:text-zinc-400">
            {t(
              'Protect the password sign-in with a code from an authenticator app (any app for time-based codes). Single sign-on is not affected: there your identity provider asks for the second factor.',
            )}
          </p>
          <FormRow label={t('Current password')}>
            <input
              className="input"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </FormRow>
          <Button type="submit" variant="primary" loading={start.isPending}>
            {t('Set up')}
          </Button>
        </form>
      )}
      {setup && (
        <Modal
          title={t('Second factor')}
          onClose={() => setSetup(null)}
          footer={
            <>
              <Button onClick={() => setSetup(null)}>{t('Cancel')}</Button>
              <Button
                variant="primary"
                loading={enable.isPending}
                disabled={code.trim().length < 6}
                onClick={() => enable.mutate()}
              >
                {t('Switch on')}
              </Button>
            </>
          }
        >
          <div className="space-y-4 text-sm">
            <p className="text-zinc-600 dark:text-zinc-400">
              {t(
                'Scan the code with your authenticator app, or type the key in. Then enter the 6-digit code the app shows.',
              )}
            </p>
            <img
              src={qr(setup.uri)}
              alt={t('QR code for the authenticator app')}
              className="mx-auto rounded-lg border bg-white"
              width={196}
              height={196}
            />
            <CopyField label={t('Key')} value={setup.secret} />
            <FormRow label={t('Code')}>
              <input
                className="input text-center font-mono tracking-widest"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                maxLength={7}
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </FormRow>
          </div>
        </Modal>
      )}
      {codes && (
        <Modal
          title={t('Recovery codes')}
          onClose={() => setCodes(null)}
          footer={
            <Button variant="primary" onClick={() => setCodes(null)}>
              {t('I have saved them')}
            </Button>
          }
        >
          <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
            {t(
              'Keep these codes somewhere safe, not on your phone. Each one signs you in once if you lose the app. They are not shown again.',
            )}
          </p>
          <pre className="rounded-lg bg-zinc-100 p-4 text-center font-mono text-sm leading-7 dark:bg-zinc-800">
            {codes.join('\n')}
          </pre>
        </Modal>
      )}
    </Card>
  );
}

export function Profile() {
  const { me } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(me.name);
  const [locale, setLocaleValue] = useState(me.locale || '');
  const [notify, setNotify] = useState(me.notifyAssigned !== false);
  const [due, setDue] = useState(me.notifyDue !== false);
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  const save = useMutation({
    mutationFn: () =>
      api('/api/me', {
        method: 'PATCH',
        body: { name, locale: locale || null, notifyAssigned: notify, notifyDue: due },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['me'] });
      toast.ok(t('Saved'));
    },
    onError: toast.error,
  });
  const change = useMutation({
    mutationFn: () => api('/api/me/password', { body: pw }),
    onSuccess: () => {
      setPw({ currentPassword: '', newPassword: '' });
      toast.ok(t('Saved'));
    },
    onError: toast.error,
  });
  return (
    <>
      <PageHeader title={t('Profile')} subtitle={me.email} />
      <div className="grid max-w-5xl gap-6 lg:grid-cols-2">
        <Card title={t('Profile')}>
          <div className="space-y-4">
            <FormRow label={t('Name')}>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
            </FormRow>
            <FormRow label={t('Language')}>
              <select className="input" value={locale} onChange={(e) => setLocaleValue(e.target.value)}>
                <option value="">Default</option>
                <option value="en">English</option>
                <option value="de">Deutsch</option>
              </select>
            </FormRow>
            <div>
              <Toggle checked={notify} onChange={setNotify} label={t('Mail me when something is assigned to me')} />
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                {t(
                  'A task, risk, finding or any other record of which you become the owner. Not for what you assign to yourself.',
                )}
              </p>
            </div>
            <div>
              <Toggle checked={due} onChange={setDue} label={t('Mail me about what is due')} />
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                {t(
                  'A reminder when a date of one of your records comes close or has passed, and a summary once a week.',
                )}
              </p>
            </div>
            <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
              {t('Save')}
            </Button>
          </div>
        </Card>
        <Card title={t('Change password')}>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              change.mutate();
            }}
          >
            {me.hasPassword && (
              <FormRow label={t('Current password')}>
                <input
                  className="input"
                  type="password"
                  autoComplete="current-password"
                  value={pw.currentPassword}
                  onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })}
                />
              </FormRow>
            )}
            <FormRow label={t('New password')} hint={t('At least 10 characters.')}>
              <input
                className="input"
                type="password"
                autoComplete="new-password"
                minLength={10}
                required
                value={pw.newPassword}
                onChange={(e) => setPw({ ...pw, newPassword: e.target.value })}
              />
            </FormRow>
            <Button type="submit" loading={change.isPending}>
              {t('Change password')}
            </Button>
          </form>
        </Card>
        <MyTrainingRecord />
        <AbsenceCard />
        <SecondFactor />
        <div className="lg:col-span-2">
          <Tokens />
        </div>
      </div>
    </>
  );
}

/** An example to copy. A line that is too long scrolls, and without a mouse that needs the focus: it has a tab stop. */
function Code({ children, className }: { children: string; className?: string }) {
  return (
    <pre
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      className={cx(
        'overflow-x-auto rounded-lg bg-zinc-950 p-4 font-mono text-xs leading-relaxed text-zinc-100',
        className,
      )}
    >
      {children}
    </pre>
  );
}

export function Developers() {
  const { branding } = useApp();
  const origin = window.location.origin;
  const mcp = JSON.stringify(
    { mcpServers: { stellwerk: { type: 'http', url: `${origin}/mcp`, headers: { Authorization: 'Bearer swk_…' } } } },
    null,
    2,
  );
  const curl = `curl -H "Authorization: Bearer swk_…" \\\n  "${origin}/api/records/risks?open=true"`;
  const create = `curl -X POST -H "Authorization: Bearer swk_…" -H "Content-Type: application/json" \\\n  -d '{"title":"Lost notebook","data":{"type":"security","severity":"medium","description":"Left on the train."}}' \\\n  "${origin}/api/records/incidents"`;
  return (
    <>
      <PageHeader
        title={t('API & MCP')}
        subtitle={t(
          'Everything in {name} is available through the REST API, and to AI assistants through the Model Context Protocol.',
        ).replace('{name}', productName(branding))}
      />
      <div className="grid max-w-5xl gap-6 lg:grid-cols-2">
        <Card
          title="REST API"
          actions={
            <a href="/api/docs" target="_blank" rel="noreferrer">
              <Button size="sm" icon={<ExternalLink className="size-3.5" />}>
                {t('API reference')}
              </Button>
            </a>
          }
        >
          <p className="mb-3 text-sm text-zinc-500 dark:text-zinc-400">
            {t('Create a token in your profile and send it as bearer token. The OpenAPI document is at')}{' '}
            <a
              className="text-brand-600 underline dark:text-brand-400"
              href="/api/openapi.json"
              target="_blank"
              rel="noreferrer"
            >
              /api/openapi.json
            </a>
            .{' '}
            {t(
              'The API reference (Swagger) lists every operation and lets you try calls with your session or a token.',
            )}{' '}
            <Link className="text-brand-600 underline dark:text-brand-400" to="/docs/developers/api">
              {t('Documentation')}
            </Link>
          </p>
          <Code>{curl}</Code>
          <Code className="mt-3">{create}</Code>
        </Card>
        <Card title="MCP">
          <p className="mb-3 text-sm text-zinc-500 dark:text-zinc-400">
            {t(
              'Streamable HTTP endpoint for MCP clients such as Claude. The assistant acts with the permissions of the token owner, and every change is in the audit log.',
            )}{' '}
            <Link className="text-brand-600 underline dark:text-brand-400" to="/docs/developers/mcp">
              {t('Documentation')}
            </Link>
          </p>
          <CopyField label={t('Address')} value={`${origin}/mcp`} />
          <Code className="mt-3">{mcp}</Code>
          <Code className="mt-3">{`claude mcp add --transport http stellwerk ${origin}/mcp \\\n  --header "Authorization: Bearer swk_…"`}</Code>
        </Card>
        <div className="lg:col-span-2">
          <Tokens />
        </div>
      </div>
    </>
  );
}

/** Who decides and is reminded in your place, and on which days. */
function AbsenceCard() {
  const { me, directory } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const a = me.absence;
  const [deputyId, setDeputy] = useState(a?.deputyId ?? '');
  const [from, setFrom] = useState(a?.absentFrom ?? '');
  const [until, setUntil] = useState(a?.absentUntil ?? '');
  const save = useMutation({
    mutationFn: (body: object) => api('/api/me', { method: 'PATCH', body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['me'] });
      toast.ok(t('Saved'));
    },
    onError: toast.error,
  });
  return (
    <Card title={t('Deputy and absence')}>
      <div className="space-y-4">
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {t(
            'While you are away, your deputy can decide the approvals addressed to you and gets the reminders for your records. Your records stay yours.',
          )}
        </p>
        {a?.absentNow && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">
            {a.deputyName
              ? `${t('You are marked as away. Your deputy:')} ${a.deputyName}`
              : t('You are marked as away, without a deputy. Nobody acts in your place.')}
          </p>
        )}
        {!!a?.standsInFor.length && (
          <p className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-900 dark:bg-brand-500/15 dark:text-brand-200">
            {t('You currently stand in for:')} {a.standsInFor.map((p) => p.name).join(', ')}
          </p>
        )}
        <FormRow label={t('Deputy')}>
          <select className="input" value={deputyId} onChange={(e) => setDeputy(e.target.value)}>
            <option value="">—</option>
            {directory.users
              .filter((u) => u.id !== me.id)
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
          </select>
        </FormRow>
        <div className="grid grid-cols-2 gap-3">
          <FormRow label={t('Away from')}>
            <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </FormRow>
          <FormRow label={t('Away until')} hint={t('Empty: until you remove the absence.')}>
            <input
              className="input"
              type="date"
              value={until}
              min={from || undefined}
              onChange={(e) => setUntil(e.target.value)}
            />
          </FormRow>
        </div>
        <div className="flex gap-2">
          <Button
            variant="primary"
            loading={save.isPending}
            onClick={() =>
              save.mutate({ deputyId: deputyId || null, absentFrom: from || null, absentUntil: until || null })
            }
          >
            {t('Save')}
          </Button>
          {(from || until) && (
            <Button
              onClick={() => {
                setFrom('');
                setUntil('');
                save.mutate({ deputyId: deputyId || null, absentFrom: null, absentUntil: null });
              }}
            >
              {t('I am back')}
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}
