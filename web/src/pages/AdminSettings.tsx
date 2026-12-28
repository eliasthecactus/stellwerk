import { today } from '../day';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Archive,
  Copy,
  Download,
  FileBadge,
  KeyRound,
  Lock,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../api';
import { at, withAt, type At, type PathTo, type Setter } from '../paths';
import type {
  AiTest,
  Approvers,
  AuditCheck,
  AuditPage,
  CertificatesAdded,
  CertificateView,
  ConnectionTest,
  MailTest,
  NewToken,
  OutboxMail,
  ScimToken,
  Settings,
  SettingsAnswer,
} from '../../../server/src/shared';
import { applyBranding, toPngDataUrl } from '../branding';
import { L, fmtDateTime, getLocale, t } from '../i18n';
import { useApp } from '../app-context';
import { AccessSettings } from './AdminAccess';
import { RiskMethodEditor } from '../components/RiskMethodEditor';
import { TenableSettings, VulnerabilityFeeds, VulnerabilitySettings } from '../components/VulnerabilityPanels';
import {
  Badge,
  Button,
  Card,
  CopyField,
  FormRow,
  Modal,
  MultiSelect,
  PageHeader,
  Spinner,
  Toggle,
  ask,
  cx,
  useToast,
} from '../components/ui';

const TABS = [
  ['general', 'General'],
  ['branding', 'Branding'],
  ['sso', 'Single sign-on'],
  ['scim', 'Provisioning (SCIM)'],
  ['mail', 'Mail'],
  ['isms', 'Risk and incidents'],
  ['ai', 'AI assistant'],
  ['integrations', 'Integrations'],
  ['certificates', 'Certificates'],
  ['access', 'Access'],
  ['backup', 'Backup'],
] as const;

/** The settings that are a text or a number, by their path. */
type TextPath = PathTo<Settings, string | number>;
/** An input for one of them. */
type TextInput = (path: TextPath, props?: React.InputHTMLAttributes<HTMLInputElement>) => React.ReactNode;

export function AdminSettings() {
  const { me, directory, meta } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<(typeof TABS)[number][0]>(() => {
    const q = new URLSearchParams(window.location.search).get('tab');
    return TABS.find(([k]) => k === q)?.[0] ?? 'general';
  });
  const { data } = useQuery({ queryKey: ['settings'], queryFn: () => api<SettingsAnswer>('/api/admin/settings') });
  const tokens = useQuery({ queryKey: ['scim-tokens'], queryFn: () => api<ScimToken[]>('/api/admin/scim-tokens') });
  const outbox = useQuery({
    queryKey: ['outbox'],
    queryFn: () => api<OutboxMail[]>('/api/admin/outbox'),
    enabled: tab === 'mail',
  });
  const [s, setS] = useState<Settings | null>(null);
  const [newToken, setNewToken] = useState('');
  const [testTo, setTestTo] = useState(me.email);
  useEffect(() => {
    if (data) setS(structuredClone(data.settings));
  }, [data]);
  // Mail clients show neither SVG nor WebP, so the server gets a PNG of the logo for mails.
  const logo = s?.branding.logo,
    mailLogo = s?.branding.mailLogo;
  useEffect(() => {
    if (!logo || mailLogo) return;
    let gone = false;
    void toPngDataUrl(logo, { height: 72, maxWidth: 440 }).then((png) => {
      if (!gone && png)
        setS((prev) =>
          prev?.branding.logo === logo ? { ...prev, branding: { ...prev.branding, mailLogo: png.url } } : prev,
        );
    });
    return () => {
      gone = true;
    };
  }, [logo, mailLogo]);
  // The page then shows what is stored: a secret the server removed, because its address changed, leaves an empty field.
  const saveFirst = async () => {
    await api('/api/admin/settings', { method: 'PUT', body: s });
    void qc.invalidateQueries({ queryKey: ['settings'] });
  };
  const save = useMutation({
    mutationFn: saveFirst,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['auth-config'] });
      void qc.invalidateQueries({ queryKey: ['integrations'] });
      void qc.invalidateQueries({ queryKey: ['access-info'] });
      toast.ok(t('Saved'));
    },
    onError: toast.error,
  });
  // Saving the risk method also moves the appetite and the protection rules on the server. Only those are taken over here,
  // so that saving this page does not write the old ones back, and changes not saved yet on the other tabs stay.
  const takeRiskSettings = () => {
    api<SettingsAnswer>('/api/admin/settings')
      .then(({ settings }) =>
        setS((prev) => prev && { ...prev, risk: settings.risk, protectionFlow: settings.protectionFlow }),
      )
      .catch(toast.error);
  };
  const test = useMutation({
    mutationFn: async () => {
      await saveFirst();
      return api<MailTest>('/api/admin/settings/test-mail', { body: { to: testTo } });
    },
    onSuccess: (r) => toast.ok(`${t('Sent')}: ${r.to}`),
    onError: toast.error,
  });
  const testAi = useMutation({
    mutationFn: async () => {
      await saveFirst();
      return api<AiTest>('/api/admin/settings/test-ai', { body: {} });
    },
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['integrations'] });
      toast.ok(`${t('Connection works')}: ${r.model}`);
    },
    onError: toast.error,
  });
  const testIntegration = useMutation({
    mutationFn: async (source: string) => {
      await saveFirst();
      return api<ConnectionTest>('/api/admin/settings/test-integration', { body: { source } });
    },
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['integrations'] });
      toast.ok(r.message);
    },
    onError: toast.error,
  });
  const createToken = useMutation({
    mutationFn: () => api<NewToken>('/api/admin/scim-tokens', { body: { name: `SCIM ${today()}` } }),
    onSuccess: (r) => {
      setNewToken(r.token);
      void qc.invalidateQueries({ queryKey: ['scim-tokens'] });
    },
    onError: toast.error,
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/api/admin/scim-tokens/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['scim-tokens'] }),
    onError: toast.error,
  });
  if (!s || !data) return <Spinner />;
  // Each change builds on the latest settings, so two changes in one click both count.
  const set: Setter<Settings> = (path, v) => setS((prev) => prev && withAt(prev, path, v));
  // What a select holds is one of its options, which the type of the event cannot say.
  const choose =
    <P extends PathTo<Settings, string>>(path: P) =>
    (e: React.ChangeEvent<HTMLSelectElement>) =>
      set(path, e.target.value as At<Settings, P>);
  // An input knows from its type whether it holds a number, which the path alone does not say.
  const text: TextInput = (path, props = {}) => (
    <input
      className="input"
      value={at(s, path) ?? ''}
      onChange={(e) =>
        setS(
          (prev) =>
            prev &&
            withAt<Settings, TextPath>(prev, path, props.type === 'number' ? Number(e.target.value) : e.target.value),
        )
      }
      {...props}
    />
  );

  return (
    <>
      <PageHeader
        title={t('Settings')}
        actions={
          <>
            <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
              {t('Save')}
            </Button>
          </>
        }
      />
      <div className="mb-5 flex flex-wrap gap-x-1 border-b">
        {TABS.map(([k, label]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={cx(
              '-mb-px border-b-2 px-3.5 py-2 text-sm whitespace-nowrap',
              tab === k
                ? 'border-brand-600 font-medium text-brand-700 dark:text-brand-300'
                : 'border-transparent text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 dark:text-zinc-400',
            )}
          >
            {t(label)}
          </button>
        ))}
      </div>
      <div className="max-w-3xl space-y-6">
        {tab === 'general' && (
          <Card>
            <div className="space-y-4">
              <FormRow
                label={t('Organisation name')}
                hint={t('Shown on the sign-in page, in mails and on supplier forms.')}
              >
                {text('general.orgName')}
              </FormRow>
              <FormRow label={t('Default language')}>
                <select className="input sm:w-1/2" value={s.general.locale} onChange={choose('general.locale')}>
                  <option value="en">English</option>
                  <option value="de">Deutsch</option>
                </select>
              </FormRow>
              <FormRow
                label={t('Public URL')}
                hint={t(
                  'Set with the BASE_URL environment variable. Used in mails, supplier links and single sign-on.',
                )}
              >
                <input className="input font-mono text-xs" readOnly value={data.baseUrl} />
              </FormRow>
            </div>
          </Card>
        )}
        {tab === 'branding' && (
          <Card>
            <div className="space-y-5">
              <FormRow
                label={t('Product name')}
                hint={t(
                  'Replaces "Stellwerk" in the navigation, the browser tab, on the sign-in page, in mails and in the API description. Leave empty to keep Stellwerk.',
                )}
              >
                <input
                  className="input sm:w-1/2"
                  maxLength={40}
                  placeholder="Stellwerk"
                  value={s.branding.name}
                  onChange={(e) => set('branding.name', e.target.value)}
                />
              </FormRow>
              <div className="grid gap-5 sm:grid-cols-2">
                <FormRow
                  label={t('Logo for light backgrounds')}
                  hint={t(
                    'PNG, JPEG, WebP or SVG, below 300 KB. Used in the navigation, on the sign-in page, on pages for suppliers, in mails and in reports.',
                  )}
                >
                  <LogoInput
                    value={s.branding.logo}
                    onChange={(v) =>
                      setS((prev) => prev && { ...prev, branding: { ...prev.branding, logo: v, mailLogo: '' } })
                    }
                  />
                </FormRow>
                <FormRow
                  label={t('Logo for dark backgrounds')}
                  hint={t(
                    'Optional. Shown in dark mode. Without it, the logo for light backgrounds is used there too.',
                  )}
                >
                  <LogoInput dark value={s.branding.logoDark} onChange={(v) => set('branding.logoDark', v)} />
                </FormRow>
              </div>
              <FormRow
                label={t('Accent colour')}
                hint={t('Used for buttons, links and highlights across the site, in mails and in reports.')}
              >
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    type="color"
                    aria-label={t('Accent colour')}
                    className="h-10 w-14 cursor-pointer rounded-lg border bg-transparent p-1"
                    value={s.branding.accent || '#4f46e5'}
                    onChange={(e) => {
                      set('branding.accent', e.target.value);
                      applyBranding({ accent: e.target.value });
                    }}
                  />
                  <input
                    className="input w-32 font-mono"
                    placeholder="#4f46e5"
                    value={s.branding.accent}
                    onChange={(e) => {
                      set('branding.accent', e.target.value);
                      if (/^#[0-9a-fA-F]{6}$/.test(e.target.value)) applyBranding({ accent: e.target.value });
                    }}
                  />
                  {['#4f46e5', '#0f766e', '#b45309', '#be123c', '#1d4ed8', '#334155'].map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={c}
                      title={c}
                      onClick={() => {
                        set('branding.accent', c);
                        applyBranding({ accent: c });
                      }}
                      className="size-7 rounded-full border-2 border-white shadow ring-1 ring-zinc-300"
                      style={{ background: c }}
                    />
                  ))}
                </div>
              </FormRow>
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed p-4">
                <Button variant="primary">{t('Example button')}</Button>
                <a className="text-sm font-medium text-brand-600 underline dark:text-brand-400">{t('Example link')}</a>
                <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
                  {t('Example label')}
                </span>
              </div>
              <MailPreview
                name={s.general.orgName || s.branding.name || 'Stellwerk'}
                accent={s.branding.accent || '#4f46e5'}
                logo={s.branding.mailLogo}
              />
            </div>
          </Card>
        )}
        {tab === 'certificates' && (
          <>
            <ServerCertificate />
            <Certificates />
          </>
        )}
        {tab === 'access' && <AccessSettings access={s.access} onChange={(v) => set('access', v)} />}
        {tab === 'backup' && <Backups text={text} />}
        {tab === 'sso' && (
          <>
            <Card
              title="OpenID Connect"
              actions={
                <Toggle
                  name="OpenID Connect"
                  checked={s.auth.oidc.enabled}
                  onChange={(v) => set('auth.oidc.enabled', v)}
                />
              }
            >
              <div className="space-y-4">
                <p className="text-sm text-zinc-500 dark:text-zinc-400">
                  {t(
                    'Works with Microsoft Entra ID and any other OpenID Connect provider (Keycloak, Okta, Authentik, Google). Register a web application there and enter this redirect URI:',
                  )}
                </p>
                <CopyField label={t('Redirect URI')} value={data.redirectUri} />
                <FormRow label="Issuer" hint="Entra ID: https://login.microsoftonline.com/<tenant-id>/v2.0">
                  {text('auth.oidc.issuer', { placeholder: 'https://login.microsoftonline.com/…/v2.0' })}
                </FormRow>
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormRow label={t('Client ID')}>{text('auth.oidc.clientId')}</FormRow>
                  <FormRow label={t('Client secret')} hint={t('Changing the issuer needs the secret entered again.')}>
                    {text('auth.oidc.clientSecret', { type: 'password', autoComplete: 'new-password' })}
                  </FormRow>
                  <FormRow label="Scopes">{text('auth.oidc.scopes')}</FormRow>
                  <FormRow
                    label={t('Groups claim')}
                    hint={t(
                      'Entra ID: add the groups claim to the ID token. Values are matched with the external ID or the name of a group.',
                    )}
                  >
                    {text('auth.oidc.groupsClaim')}
                  </FormRow>
                  <FormRow label={t('Button label')}>{text('auth.oidc.buttonLabel')}</FormRow>
                  <FormRow
                    label={t('Domains for single sign-on')}
                    hint={t(
                      'Mail domains whose people go straight to single sign-on after typing their address, for example example.com. Other addresses get the password field.',
                    )}
                  >
                    {text('auth.oidc.domains', { placeholder: 'example.com, example.ch' })}
                  </FormRow>
                  <FormRow label={t('Group for new users')}>
                    <select
                      className="input"
                      value={s.auth.oidc.defaultGroupId}
                      onChange={(e) => set('auth.oidc.defaultGroupId', e.target.value)}
                    >
                      <option value="">{t('No group')}</option>
                      {directory.groups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  </FormRow>
                </div>
                <Toggle
                  checked={s.auth.oidc.autoProvision}
                  onChange={(v) => set('auth.oidc.autoProvision', v)}
                  label={t('Create users at their first sign-in')}
                />
              </div>
            </Card>
            <Card title={t('Password')}>
              <Toggle
                checked={s.auth.localEnabled}
                onChange={(v) => set('auth.localEnabled', v)}
                label={t('Allow sign-in with email and password')}
              />
              <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
                {t(
                  'Keep this on until single sign-on is tested. When it is off, only the emergency administrator ({email}) signs in with a password: it always can, and single sign-on and SCIM never change it.',
                ).replace('{email}', data.adminEmail)}
              </p>
            </Card>
          </>
        )}
        {tab === 'scim' && (
          <Card
            title="SCIM 2.0"
            actions={<Toggle name="SCIM 2.0" checked={s.scim.enabled} onChange={(v) => set('scim.enabled', v)} />}
          >
            <div className="space-y-4">
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                {t(
                  'The identity provider creates, updates and disables users and groups here. In Entra ID: Enterprise application → Provisioning → Automatic, then enter the tenant URL and a secret token. Assign roles to the provisioned groups under Groups.',
                )}
              </p>
              <FormRow label={t('Tenant URL')}>
                <CopyField value={data.scimUrl} />
              </FormRow>
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="label mb-0">{t('Secret tokens')}</span>
                  <Button
                    size="sm"
                    icon={<Plus className="size-3.5" />}
                    loading={createToken.isPending}
                    onClick={() => createToken.mutate()}
                  >
                    {t('Create token')}
                  </Button>
                </div>
                <ul className="divide-y rounded-lg border">
                  {(tokens.data || []).map((tk) => (
                    <li key={tk.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                      <span className="flex-1">
                        {tk.name}{' '}
                        <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">{tk.prefix}…</span>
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
              </div>
            </div>
          </Card>
        )}
        {tab === 'mail' && (
          <>
            <Card title={t('Mail')}>
              <div className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormRow label={t('Delivery')}>
                    <select className="input" value={s.mail.transport} onChange={choose('mail.transport')}>
                      <option value="none">{t('Off')}</option>
                      <option value="smtp">SMTP</option>
                      <option value="graph">Exchange Online (Microsoft Graph)</option>
                    </select>
                  </FormRow>
                  <FormRow label={t('Sender address')}>
                    {text('mail.from', { type: 'email', placeholder: 'isms@example.com' })}
                  </FormRow>
                </div>
                {s.mail.transport === 'smtp' && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <FormRow label="Host">{text('mail.smtp.host')}</FormRow>
                    <div className="grid grid-cols-2 gap-3">
                      <FormRow label="Port">{text('mail.smtp.port', { type: 'number' })}</FormRow>
                      <FormRow label={t('Security')}>
                        <select className="input" value={s.mail.smtp.security} onChange={choose('mail.smtp.security')}>
                          <option value="starttls">STARTTLS</option>
                          <option value="tls">TLS (SMTPS)</option>
                          <option value="none">{t('No encryption')}</option>
                        </select>
                      </FormRow>
                    </div>
                    <FormRow label={t('User name')}>{text('mail.smtp.user', { autoComplete: 'off' })}</FormRow>
                    <FormRow
                      label={t('Password')}
                      hint={t('Changing the host or the port needs the password entered again.')}
                    >
                      {text('mail.smtp.password', { type: 'password', autoComplete: 'new-password' })}
                    </FormRow>
                  </div>
                )}
                {s.mail.transport === 'graph' && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <p className="text-sm text-zinc-500 sm:col-span-2 dark:text-zinc-400">
                      {t('Needs an app registration with the application permission')} <code>Mail.Send</code>{' '}
                      {t('and admin consent. Limit it to the sender mailbox with an application access policy.')}
                    </p>
                    <FormRow label={t('Tenant ID')}>{text('mail.graph.tenantId')}</FormRow>
                    <FormRow label={t('Client ID')}>{text('mail.graph.clientId')}</FormRow>
                    <FormRow label={t('Client secret')}>
                      {text('mail.graph.clientSecret', { type: 'password', autoComplete: 'new-password' })}
                    </FormRow>
                    <FormRow label={t('Sender mailbox')} hint={t('Defaults to the sender address.')}>
                      {text('mail.graph.sender')}
                    </FormRow>
                  </div>
                )}
                {s.mail.transport !== 'none' && (
                  <div className="flex flex-wrap items-end gap-2 border-t pt-4">
                    <div className="min-w-52 flex-1">
                      <FormRow label={t('Send test mail')}>
                        <input
                          className="input"
                          type="email"
                          value={testTo}
                          onChange={(e) => setTestTo(e.target.value)}
                        />
                      </FormRow>
                    </div>
                    <Button loading={test.isPending} onClick={() => test.mutate()}>
                      {t('Send test mail')}
                    </Button>
                  </div>
                )}
              </div>
            </Card>
            <Card title={t('Outbox')} pad={false}>
              {/* A long list scrolls, and without a mouse that needs the focus: it has a tab stop. */}
              <ul
                className="max-h-80 divide-y overflow-y-auto"
                // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
                tabIndex={0}
                aria-label={t('Outbox')}
              >
                {(outbox.data || []).map((m) => (
                  <li key={m.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                    <span className="w-32 shrink-0 text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
                      {fmtDateTime(m.created_at)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{m.subject}</span>
                      <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
                        {m.recipient}
                        {m.last_error ? ` · ${m.last_error}` : ''}
                      </span>
                    </span>
                    <Badge color={m.status === 'sent' ? 'green' : m.status === 'failed' ? 'red' : 'amber'}>
                      {m.status}
                    </Badge>
                  </li>
                ))}
                {!outbox.data?.length && <li className="px-5 py-4 text-sm text-zinc-500 dark:text-zinc-400">—</li>}
              </ul>
            </Card>
          </>
        )}
        {tab === 'ai' && (
          <Card title={t('AI assistant')}>
            <div className="space-y-4">
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                {t(
                  'Adds a menu to long text fields that rewrites, expands, shortens, translates or drafts text. Nothing is changed until the person accepts the suggestion.',
                )}
              </p>
              <FormRow
                label={t('Provider')}
                hint={
                  s.ai.provider === 'none' && data.settings.ai.apiKey
                    ? t('Switching the assistant off removes the stored API key.')
                    : undefined
                }
              >
                <select className="input sm:w-1/2" value={s.ai.provider} onChange={choose('ai.provider')}>
                  <option value="none">{t('Off')}</option>
                  <option value="anthropic">Claude (Anthropic)</option>
                  <option value="openai">OpenAI</option>
                  <option value="openrouter">OpenRouter</option>
                  <option value="litellm">LiteLLM</option>
                  <option value="foundry">Microsoft Foundry (Azure)</option>
                </select>
              </FormRow>
              {s.ai.provider !== 'none' && (
                <>
                  <FormRow
                    label={t('Address')}
                    hint={
                      s.ai.provider === 'foundry'
                        ? t('Endpoint of your Foundry resource, for example https://my-resource.services.ai.azure.com')
                        : s.ai.provider === 'litellm'
                          ? t('Address of your LiteLLM proxy, for example https://litellm.example.ch/v1')
                          : t('Leave empty for the standard address of the provider.')
                    }
                  >
                    {text('ai.baseUrl', {
                      placeholder:
                        s.ai.provider === 'foundry'
                          ? 'https://my-resource.services.ai.azure.com'
                          : s.ai.provider === 'litellm'
                            ? 'https://litellm.example.ch/v1'
                            : s.ai.provider === 'openrouter'
                              ? 'https://openrouter.ai/api/v1'
                              : s.ai.provider === 'openai'
                                ? 'https://api.openai.com/v1'
                                : 'https://api.anthropic.com',
                    })}
                  </FormRow>
                  <FormRow
                    label={t('API key')}
                    hint={t('Changing the provider or the address needs the key entered again.')}
                  >
                    {text('ai.apiKey', { type: 'password', autoComplete: 'new-password' })}
                  </FormRow>
                  <FormRow
                    label={t(s.ai.provider === 'foundry' ? 'Deployment name' : 'Model')}
                    hint={t(
                      s.ai.provider === 'foundry'
                        ? 'The name you gave the deployment in Foundry, not the model name.'
                        : 'The model name as the provider spells it.',
                    )}
                  >
                    {text('ai.model', {
                      placeholder:
                        s.ai.provider === 'anthropic'
                          ? 'claude-opus-5-5'
                          : s.ai.provider === 'openrouter'
                            ? 'anthropic/claude-opus-5.5'
                            : s.ai.provider === 'openai'
                              ? 'gpt-…'
                              : '',
                    })}
                  </FormRow>
                  {s.ai.provider === 'foundry' && (
                    <FormRow
                      label="API"
                      hint={t(
                        'Automatic uses the Claude API when the deployment name contains "claude". Choose it by hand if your deployment is named differently.',
                      )}
                    >
                      <select className="input sm:w-1/2" value={s.ai.foundryApi} onChange={choose('ai.foundryApi')}>
                        <option value="auto">{t('Automatic')}</option>
                        <option value="openai">OpenAI-compatible (GPT, Llama, Mistral, …)</option>
                        <option value="anthropic">Claude</option>
                      </select>
                    </FormRow>
                  )}
                  <Toggle
                    checked={s.ai.shareContext}
                    onChange={(v) => set('ai.shareContext', v)}
                    label={t('Send the other fields and links of the record as context')}
                  />
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {t(
                      'The text of the field, and with this switch the rest of the record, is sent to the provider. Choose a provider that your data protection rules allow.',
                    )}
                  </p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {t(
                      'The chat "Ask the ISMS" is offered to everybody whose role holds the permission "AI chat: ask the ISMS". Set it under Administration, Roles.',
                    )}
                  </p>
                  <div className="border-t pt-4">
                    <Button loading={testAi.isPending} onClick={() => testAi.mutate()}>
                      {t('Save and test')}
                    </Button>
                  </div>
                </>
              )}
            </div>
          </Card>
        )}
        {tab === 'integrations' && (
          <>
            <Card
              title="Microsoft 365"
              actions={
                <Toggle
                  name="Microsoft 365"
                  checked={s.integrations.m365.enabled}
                  onChange={(v) => set('integrations.m365.enabled', v)}
                />
              }
            >
              <div className="space-y-4">
                <p className="text-sm text-zinc-600 dark:text-zinc-400">
                  {t(
                    'Lets KPIs read figures from Microsoft Graph, for example how many users have MFA or how many devices are compliant. Stellwerk only sends GET requests.',
                  )}
                </p>
                <FormRow label={t('Tenant ID')}>
                  {text('integrations.m365.tenantId', { placeholder: '00000000-0000-0000-0000-000000000000' })}
                </FormRow>
                <FormRow label={t('Application (client) ID')}>{text('integrations.m365.clientId')}</FormRow>
                <FormRow
                  label={t('Client secret')}
                  hint={t(
                    'Register an app in Entra ID and grant it application permissions for what the KPIs read, for example AuditLog.Read.All, DeviceManagementManagedDevices.Read.All or SecurityEvents.Read.All, with admin consent.',
                  )}
                >
                  {text('integrations.m365.clientSecret', { type: 'password', autoComplete: 'new-password' })}
                </FormRow>
                <div className="border-t pt-4">
                  <Button
                    loading={testIntegration.isPending && testIntegration.variables === 'm365'}
                    onClick={() => testIntegration.mutate('m365')}
                  >
                    {t('Save and test')}
                  </Button>
                </div>
              </div>
            </Card>
            <Card
              title="d.velop documents (d.3)"
              actions={
                <Toggle
                  name="d.velop documents (d.3)"
                  checked={s.integrations.d3.enabled}
                  onChange={(v) => set('integrations.d3.enabled', v)}
                />
              }
            >
              <div className="space-y-4">
                <p className="text-sm text-zinc-600 dark:text-zinc-400">
                  {t(
                    'Lets people reference d.3 documents on any record. Works with a cloud tenant and with d.3one on your own servers.',
                  )}
                </p>
                <FormRow
                  label={t('Address')}
                  hint={t('Cloud: https://<tenant>.d-velop.cloud. On your own servers: the address of d.3one.')}
                >
                  {text('integrations.d3.baseUrl', { placeholder: 'https://tenant.d-velop.cloud' })}
                </FormRow>
                <FormRow
                  label={t('API key')}
                  hint={t(
                    'Created in d.velop under Configuration, Login options, API keys. Searches run with the rights of this user. Changing the address needs the key entered again.',
                  )}
                >
                  {text('integrations.d3.apiKey', { type: 'password', autoComplete: 'new-password' })}
                </FormRow>
                <FormRow
                  label={t('Repository ID')}
                  hint={t('Leave empty to use the first repository. The test lists all of them.')}
                >
                  {text('integrations.d3.repositoryId')}
                </FormRow>
                <div className="border-t pt-4">
                  <Button
                    loading={testIntegration.isPending && testIntegration.variables === 'd3'}
                    onClick={() => testIntegration.mutate('d3')}
                  >
                    {t('Save and test')}
                  </Button>
                </div>
              </div>
            </Card>
            <Card
              title="TOPdesk"
              actions={
                <Toggle
                  name="TOPdesk"
                  checked={s.integrations.topdesk.enabled}
                  onChange={(v) => set('integrations.topdesk.enabled', v)}
                />
              }
            >
              <div className="space-y-4">
                <p className="text-sm text-zinc-600 dark:text-zinc-400">
                  {t('Lets people reference TOPdesk assets and tickets on any record.')}
                </p>
                <FormRow label={t('Address')}>
                  {text('integrations.topdesk.baseUrl', { placeholder: 'https://company.topdesk.net' })}
                </FormRow>
                <FormRow label={t('Operator login')}>
                  {text('integrations.topdesk.username', { autoComplete: 'off' })}
                </FormRow>
                <FormRow
                  label={t('Application password')}
                  hint={t(
                    'Created in TOPdesk under My settings. The operator needs read access to the REST API, asset management and incidents. Changing the address needs the password entered again.',
                  )}
                >
                  {text('integrations.topdesk.password', { type: 'password', autoComplete: 'new-password' })}
                </FormRow>
                <div className="border-t pt-4">
                  <Button
                    loading={testIntegration.isPending && testIntegration.variables === 'topdesk'}
                    onClick={() => testIntegration.mutate('topdesk')}
                  >
                    {t('Save and test')}
                  </Button>
                </div>
              </div>
            </Card>
            <TenableSettings value={s.integrations.tenable} onChange={set} saveFirst={saveFirst} />
            <VulnerabilityFeeds value={s.vulnerabilities.feeds} onChange={set} saveFirst={saveFirst} />
            <HttpConnections />
          </>
        )}
        {tab === 'mail' && (
          <Card title={t('Reminders')}>
            <div className="space-y-4">
              <div>
                <Toggle
                  checked={s.notifications.reminders}
                  onChange={(v) => set('notifications.reminders', v)}
                  label={t('Remind owners when a date comes close or has passed')}
                />
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  {t(
                    'Due dates, review dates, contract ends, expiring evidence and reporting deadlines of incidents. One mail when the date comes close, one when it has passed. Everybody can switch this off in their profile.',
                  )}
                </p>
              </div>
              <FormRow label={t('Days ahead')}>
                <input
                  className="input w-24"
                  type="number"
                  min={1}
                  max={60}
                  value={s.notifications.reminderDays}
                  onChange={(e) => set('notifications.reminderDays', Number(e.target.value))}
                />
              </FormRow>
              <div className="border-t pt-4">
                <Toggle
                  checked={s.notifications.digest}
                  onChange={(v) => set('notifications.digest', v)}
                  label={t('Send a weekly summary')}
                />
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  {t(
                    'What is overdue, what is due in the next seven days, and which approvals and policies wait. People with nothing on their desk get no mail.',
                  )}
                </p>
              </div>
              <div className="flex gap-3">
                <FormRow label={t('Weekday')}>
                  <select
                    className="input w-auto"
                    value={s.notifications.digestWeekday}
                    onChange={(e) => set('notifications.digestWeekday', Number(e.target.value))}
                  >
                    {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, i) => (
                      <option key={d} value={i}>
                        {t(d)}
                      </option>
                    ))}
                  </select>
                </FormRow>
                <FormRow label={t('From (hour, server time)')}>
                  <input
                    className="input w-24"
                    type="number"
                    min={0}
                    max={23}
                    value={s.notifications.digestHour}
                    onChange={(e) => set('notifications.digestHour', Number(e.target.value))}
                  />
                </FormRow>
              </div>
            </div>
          </Card>
        )}
        {tab === 'isms' && (
          <>
            <Card title={t('Risk appetite')}>
              <div className="space-y-4">
                <p className="text-sm text-zinc-600 dark:text-zinc-400">
                  {t(
                    'The highest score (likelihood times impact) a risk may have without a decision. A risk above it shows up in the gap check and on the dashboard until it is treated down or formally accepted. The score after treatment counts if it is rated. 0: no appetite.',
                  )}
                </p>
                <FormRow label={t('Highest acceptable score')} hint={`${t('At most')} ${meta.risk.max}`}>
                  <input
                    className="input w-24"
                    type="number"
                    min={0}
                    max={meta.risk.max}
                    value={s.risk.appetite}
                    onChange={(e) => set('risk.appetite', Number(e.target.value))}
                  />
                </FormRow>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {t(
                    'Who may accept a risk is decided by the permission "Risks: accept formally" (roles ISMS Manager and Administrator).',
                  )}
                </p>
              </div>
            </Card>
            <RiskMethodEditor onSaved={takeRiskSettings} />
            <DocumentSettings value={s.documents} onChange={(v) => set('documents', v)} />
            <Card title={t('Exceptions')}>
              <div className="space-y-4">
                <p className="text-sm text-zinc-600 dark:text-zinc-400">
                  {t(
                    'Every exception to a policy or control ends on a date. The gap check points out exceptions that run longer than this; a renewal starts with this duration.',
                  )}
                </p>
                <FormRow label={t('Longest duration in months')}>
                  <input
                    className="input w-24"
                    type="number"
                    min={1}
                    max={60}
                    value={s.exceptions.maxMonths}
                    onChange={(e) => set('exceptions.maxMonths', Number(e.target.value))}
                  />
                </FormRow>
                <Toggle
                  checked={s.exceptions.selfApproval}
                  onChange={(v) => set('exceptions.selfApproval', v)}
                  label={t('The requester or owner may approve their own exception (small teams)')}
                />
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {t(
                    'Who may approve exceptions is decided by the permission "Exceptions: approve or reject" (role ISMS Manager).',
                  )}
                </p>
              </div>
            </Card>
            <ProtectionFlowSettings
              value={s.protectionFlow}
              levels={meta.risk.protection}
              onChange={(v) => set('protectionFlow', v)}
            />
            <Card title={t('Data protection')}>
              <div className="space-y-4">
                <p className="text-sm text-zinc-600 dark:text-zinc-400">
                  {t(
                    'The data protection advisor (DSG Art. 10) is named on DPIAs. Who may sign off a DPIA is decided by the permission "DPIAs: sign off" (role ISMS Manager).',
                  )}
                </p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormRow label={t('Data protection advisor')}>
                    <input
                      className="input"
                      value={s.privacy.advisorName}
                      onChange={(e) => set('privacy.advisorName', e.target.value)}
                    />
                  </FormRow>
                  <FormRow label={t('Email')}>
                    <input
                      className="input"
                      type="email"
                      value={s.privacy.advisorEmail}
                      onChange={(e) => set('privacy.advisorEmail', e.target.value)}
                    />
                  </FormRow>
                </div>
              </div>
            </Card>
            <Card title={t('Training')}>
              <div className="space-y-4">
                <FormRow
                  label={t('Completion threshold (%)')}
                  hint={t(
                    'A closed training campaign at or above it is evidence that passes; from 50 % it partly passes. Below it, the gap check names the training.',
                  )}
                >
                  <input
                    className="input max-w-32"
                    type="number"
                    min={1}
                    max={100}
                    value={s.training.completionThreshold}
                    onChange={(e) => set('training.completionThreshold', Number(e.target.value))}
                  />
                </FormRow>
                <Toggle
                  checked={s.training.phishingPerPerson}
                  onChange={(v) => set('training.phishingPerPerson', v)}
                  label={t('Keep phishing results per person')}
                />
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {t(
                    'Off: only counts are kept, and the names in an import are not stored. Per-person results are employee data: agree on them with the employee representatives and data protection first. Only people who manage campaigns see them.',
                  )}
                </p>
              </div>
            </Card>
            <VulnerabilitySettings value={s.vulnerabilities} onChange={set} />
            <Card
              title={t('Reporting deadlines of incidents')}
              actions={
                <Button
                  size="sm"
                  icon={<Plus className="size-3.5" />}
                  onClick={() =>
                    set('incidents.deadlines', [
                      ...s.incidents.deadlines,
                      { id: '', name: '', hours: 24, enabled: true, applies: 'severe' },
                    ])
                  }
                >
                  {t('Add')}
                </Button>
              }
            >
              <div className="space-y-4">
                <p className="text-sm text-zinc-600 dark:text-zinc-400">
                  {t(
                    'Switch on the duties that apply to your organisation, or add your own (a contract, an insurer). The clock starts when the incident was detected. Which duties apply is a legal question this list cannot answer for you.',
                  )}
                </p>
                {s.incidents.deadlines.map((d, i) => (
                  <div key={i} className="space-y-2 rounded-lg border p-3">
                    <div className="flex items-center gap-2">
                      <Toggle
                        name={`${t('Enabled')}: ${d.name || i + 1}`}
                        checked={d.enabled}
                        onChange={(v) => set(`incidents.deadlines.${i}.enabled`, v)}
                      />
                      <input
                        className="input"
                        aria-label={t('Name')}
                        placeholder={t('Name')}
                        value={d.name}
                        onChange={(e) => set(`incidents.deadlines.${i}.name`, e.target.value)}
                      />
                      <button
                        aria-label={t('Delete')}
                        className="rounded p-1.5 text-zinc-400 hover:text-red-600"
                        onClick={() =>
                          set(
                            'incidents.deadlines',
                            s.incidents.deadlines.filter((_, n) => n !== i),
                          )
                        }
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <input
                        className="input w-24"
                        type="number"
                        min={1}
                        aria-label={t('Hours')}
                        value={d.hours}
                        onChange={(e) => set(`incidents.deadlines.${i}.hours`, Number(e.target.value))}
                      />
                      <span className="text-zinc-500 dark:text-zinc-400">{t('hours, for')}</span>
                      <select
                        className="input w-auto"
                        aria-label={t('Applies to')}
                        value={d.applies}
                        onChange={choose(`incidents.deadlines.${i}.applies`)}
                      >
                        <option value="all">{t('all incidents')}</option>
                        <option value="severe">{t('severity high or critical')}</option>
                        <option value="security_severe">
                          {t('security incidents, data breaches and outages of severity high or critical')}
                        </option>
                        <option value="personal_data">{t('incidents with personal data')}</option>
                      </select>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </>
        )}
      </div>
      {newToken && (
        <Modal
          title={t('SCIM token')}
          onClose={() => setNewToken('')}
          footer={
            <Button variant="primary" onClick={() => setNewToken('')}>
              {t('Close')}
            </Button>
          }
        >
          <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
            {t('Copy the token now. It is not shown again.')}
          </p>
          <CopyField label={t('Token')} value={newToken} />
        </Modal>
      )}
    </>
  );
}

export function AdminAudit() {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const { data } = useQuery({
    queryKey: ['audit', q, offset],
    queryFn: () => api<AuditPage>(`/api/admin/audit?limit=100&offset=${offset}&search=${encodeURIComponent(q)}`),
  });
  const verify = useMutation({
    mutationFn: () => api<AuditCheck>('/api/admin/audit/verify'),
    onSuccess: (r) =>
      r.ok ? toast.ok(`OK · ${r.entries}`) : toast.error(new Error(`Chain broken at entry ${r.brokenAt}`)),
    onError: toast.error,
  });
  return (
    <>
      <PageHeader
        title={t('Audit log')}
        subtitle={t(
          'Every change is recorded. Each entry carries the hash of the one before it, so later changes to the log are detectable.',
        )}
        actions={
          <Button icon={<ShieldCheck className="size-4" />} loading={verify.isPending} onClick={() => verify.mutate()}>
            {t('Verify integrity')}
          </Button>
        }
      />
      <Card pad={false}>
        <form
          className="border-b p-3"
          onSubmit={(e) => {
            e.preventDefault();
            setOffset(0);
            setQ(search);
          }}
        >
          <input
            className="input max-w-sm"
            placeholder={t('Search records…')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </form>
        {!data ? (
          <Spinner />
        ) : (
          // On a narrow screen the table scrolls sideways, and without a mouse that needs the focus: it has a tab stop.
          <div
            className="overflow-x-auto"
            // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            role="region"
            aria-label={t('Audit log')}
          >
            <table className="w-full">
              <thead className="border-b bg-zinc-50/60 dark:bg-zinc-800/30">
                <tr>
                  <th className="th">{t('Time')}</th>
                  <th className="th">{t('Actor')}</th>
                  <th className="th">{t('Action')}</th>
                  <th className="th">{t('Summary')}</th>
                  <th className="th">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.items.map((a) => (
                  <tr key={a.seq} title={a.hash}>
                    <td className="td whitespace-nowrap text-zinc-500 tabular-nums dark:text-zinc-400">
                      {fmtDateTime(a.ts)}
                    </td>
                    <td className="td whitespace-nowrap">{a.actor}</td>
                    <td className="td font-mono text-xs whitespace-nowrap">{a.action}</td>
                    <td className="td max-w-md truncate text-zinc-600 dark:text-zinc-400">{a.summary}</td>
                    <td className="td font-mono text-xs text-zinc-500 dark:text-zinc-400">{a.ip}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && (
          <div className="flex items-center justify-between border-t px-4 py-2.5 text-xs text-zinc-500 dark:text-zinc-400">
            <span className="tabular-nums">
              {offset + 1}–{Math.min(offset + 100, data.total)} {t('of')} {data.total}
            </span>
            <div className="flex gap-2">
              <Button size="sm" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 100))}>
                {t('Previous')}
              </Button>
              <Button size="sm" disabled={offset + 100 >= data.total} onClick={() => setOffset(offset + 100)}>
                {t('Next')}
              </Button>
            </div>
          </div>
        )}
      </Card>
    </>
  );
}

function LogoInput({ value, onChange, dark }: { value: string; onChange: (v: string) => void; dark?: boolean }) {
  const toast = useToast();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div
        className={cx(
          'flex h-16 w-full items-center justify-center rounded-lg border px-4',
          dark ? 'border-zinc-700 bg-zinc-900' : 'bg-white',
        )}
      >
        {value ? (
          <img src={value} alt="" className="max-h-10 max-w-48 object-contain" />
        ) : (
          <span className={cx('text-xs', dark ? 'text-zinc-400' : 'text-zinc-500')}>{t('No logo')}</span>
        )}
      </div>
      <label className="cursor-pointer rounded-lg border px-3 py-2 text-sm font-medium hover:bg-zinc-50 dark:hover:bg-zinc-800">
        {t('Choose file')}
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp,image/svg+xml"
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            if (file.size > 290_000) {
              toast.error(new Error(t('The logo is too large. Use an image below 300 KB.')));
              return;
            }
            const reader = new FileReader();
            reader.onload = () => onChange(String(reader.result));
            reader.readAsDataURL(file);
          }}
        />
      </label>
      {value && (
        <Button variant="ghost" onClick={() => onChange('')}>
          {t('Remove')}
        </Button>
      )}
    </div>
  );
}

/** How the head of a mail looks, drawn like the server's mail template. */
function MailPreview({ name, accent, logo }: { name: string; accent: string; logo: string }) {
  return (
    <div>
      <div className="label">{t('Mails')}</div>
      <div className="rounded-lg border bg-[#f4f4f7] p-4 text-[#1f2433]">
        <div className="mb-3 text-[13px] font-bold tracking-wide" style={{ color: accent }}>
          {logo ? (
            <img src={logo} alt="" style={{ height: 36, maxWidth: 220 }} className="object-contain" />
          ) : (
            name.toUpperCase()
          )}
        </div>
        <div className="rounded-xl border border-[#e6e7ee] bg-white p-4 text-sm">
          <div className="mb-2 font-semibold">{t('Example mail')}</div>
          <span
            className="inline-block rounded-lg px-3 py-1.5 text-xs font-semibold text-white"
            style={{ background: accent }}
          >
            {t('Show')}
          </span>
        </div>
      </div>
      <p className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400">
        {t(
          'The logo travels in the mail as an attached PNG image, so mail clients show it without loading anything from the web.',
        )}
      </p>
    </div>
  );
}

type Cert = CertificateView;
type ConnCheck = {
  host: string;
  port: number;
  trusted: boolean;
  error: string | null;
  chain: {
    subject: string;
    issuer: string;
    validTo: string;
    fingerprint: string;
    pem: string;
    ca: boolean;
    known: boolean;
  }[];
};

const certKind = (c: { ca: boolean; subject: string; issuer: string }) =>
  c.ca
    ? c.subject === c.issuer
      ? 'Root CA'
      : 'Intermediate CA'
    : c.subject === c.issuer
      ? 'Self-signed'
      : 'Server certificate';
const shortFp = (fp: string) => fp.split(':').slice(0, 8).join(':') + '…';

/** Reads a certificate file: PEM as text, DER as base64. */
async function readCertFile(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  if (text.includes('-----BEGIN')) return text;
  let bin = '';
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin);
}

function Certificates() {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: ['certificates'], queryFn: () => api<Cert[]>('/api/admin/certificates') });
  const [target, setTarget] = useState('');
  const [check, setCheck] = useState<ConnCheck | null>(null);
  const add = useMutation({
    mutationFn: (content: string) => api<CertificatesAdded>('/api/admin/certificates', { body: { content } }),
    onSuccess: (r) => {
      qc.setQueryData(['certificates'], r.certificates);
      toast.ok(r.added.length ? t('Certificate added') : t('This certificate is already trusted'));
      if (target && check) run.mutate();
    },
    onError: toast.error,
  });
  const del = useMutation({
    mutationFn: (id: string) => api(`/api/admin/certificates/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['certificates'] }),
    onError: toast.error,
  });
  const run = useMutation({
    mutationFn: () => api<ConnCheck>('/api/admin/certificates/check', { body: { target } }),
    onSuccess: setCheck,
    onError: (e) => {
      setCheck(null);
      toast.error(e);
    },
  });

  return (
    <>
      <Card
        title={t('Trusted certificates')}
        actions={
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium hover:bg-zinc-50 dark:hover:bg-zinc-800">
            <Upload className="size-4" />
            {t('Upload certificate')}
            <input
              type="file"
              accept=".pem,.crt,.cer,.der,application/x-x509-ca-cert,application/pkix-cert"
              className="sr-only"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) add.mutate(await readCertFile(f));
              }}
            />
          </label>
        }
      >
        <p className="mb-4 text-sm text-zinc-500 dark:text-zinc-400">
          {t(
            'Certificates of your own certificate authority, or the self-signed certificate of a server, that connections from here should accept. They apply to mail (SMTP), single sign-on, TOPdesk, d.3, the AI connection, Microsoft Graph and webhooks. Upload the root certificate, never a private key.',
          )}
        </p>
        <ul className="divide-y rounded-lg border">
          {(list.data || []).map((c) => (
            <li key={c.id} className="flex items-start gap-3 px-3 py-2.5 text-sm">
              <FileBadge className="mt-0.5 size-4 shrink-0 text-zinc-400" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{c.name}</span>
                  <Badge>{t(certKind(c))}</Badge>
                  {c.expired && <Badge color="red">{t('Expired')}</Badge>}
                </div>
                <div className="truncate text-xs text-zinc-500 dark:text-zinc-400" title={c.subject}>
                  {c.subject}
                </div>
                <div className="text-xs text-zinc-500 dark:text-zinc-400">
                  {t('Valid until')} {fmtDateTime(c.validTo)} ·{' '}
                  <span className="font-mono" title={c.fingerprint}>
                    SHA-256 {shortFp(c.fingerprint)}
                  </span>
                </div>
              </div>
              <button
                aria-label={t('Remove')}
                title={t('Remove')}
                className="rounded p-1 text-zinc-400 hover:text-red-600"
                onClick={async () => {
                  if (await ask(t('Stop trusting this certificate?'))) del.mutate(c.id);
                }}
              >
                <Trash2 className="size-4" />
              </button>
            </li>
          ))}
          {!list.data?.length && (
            <li className="px-3 py-3 text-sm text-zinc-500 dark:text-zinc-400">
              {t('No own certificates. Only the publicly trusted ones are accepted.')}
            </li>
          )}
        </ul>
      </Card>
      <Card title={t('Check a connection')}>
        <p className="mb-3 text-sm text-zinc-500 dark:text-zinc-400">
          {t(
            'Shows whether a server is trusted from here and which certificates it presents. Port 25 and 587 are checked with STARTTLS.',
          )}
        </p>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (target.trim()) run.mutate();
          }}
        >
          <input
            className="input"
            placeholder="https://topdesk.example.local, smtp.example.local:587"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          />
          <Button type="submit" loading={run.isPending}>
            {t('Check')}
          </Button>
        </form>
        {check && (
          <div className="mt-4 space-y-3">
            <div
              className={cx(
                'flex items-start gap-2 rounded-lg px-3 py-2 text-sm',
                check.trusted
                  ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300'
                  : 'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300',
              )}
            >
              {check.trusted ? (
                <ShieldCheck className="mt-0.5 size-4 shrink-0" />
              ) : (
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              )}
              <span>
                {check.trusted
                  ? t('{host} is trusted.').replace('{host}', `${check.host}:${check.port}`)
                  : `${t('{host} is not trusted.').replace('{host}', `${check.host}:${check.port}`)} ${check.error ? t(check.error) : ''}`}
              </span>
            </div>
            <ul className="divide-y rounded-lg border">
              {check.chain.map((c, i) => (
                <li key={c.fingerprint} className="flex items-start gap-3 px-3 py-2.5 text-sm">
                  <span className="mt-0.5 w-4 shrink-0 text-center text-xs text-zinc-500 dark:text-zinc-400">
                    {i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-medium" title={c.subject}>
                        {c.subject}
                      </span>
                      <Badge>{t(certKind(c))}</Badge>
                      {c.known && <Badge color="green">{t('Trusted here')}</Badge>}
                    </div>
                    <div className="truncate text-xs text-zinc-500 dark:text-zinc-400" title={c.issuer}>
                      {t('Issued by')} {c.issuer}
                    </div>
                    <div className="text-xs text-zinc-500 dark:text-zinc-400">
                      {t('Valid until')} {fmtDateTime(c.validTo)} ·{' '}
                      <span className="font-mono" title={c.fingerprint}>
                        SHA-256 {shortFp(c.fingerprint)}
                      </span>
                    </div>
                  </div>
                  {!check.trusted && !c.known && (c.ca || c.subject === c.issuer) && (
                    <Button
                      size="sm"
                      loading={add.isPending}
                      onClick={async () => {
                        if (
                          await ask(
                            t(
                              'Trust this certificate for all connections? Compare the fingerprint with the one your IT gives you first.',
                            ) + `\n\nSHA-256 ${c.fingerprint}`,
                          )
                        )
                          add.mutate(c.pem);
                      }}
                    >
                      {t('Trust')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            {!check.trusted && !check.chain.some((c) => c.ca || c.subject === c.issuer) && (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {t('The server does not send its root certificate. Upload it from your certificate authority.')}
              </p>
            )}
          </div>
        )}
      </Card>
    </>
  );
}

type ServerCert = {
  source: 'self-signed' | 'uploaded' | 'files';
  renewsAutomatically: boolean;
  renewDays: number;
  names: string[];
  certificate: {
    subject: string;
    issuer: string;
    altNames: string[];
    validFrom: string;
    validTo: string;
    fingerprint: string;
    chainLength: number;
    expired: boolean;
    daysLeft: number;
  };
  pending: { subject: string; altNames: string[]; createdAt: string; csr: string } | null;
};

const SOURCE_TEXT: Record<ServerCert['source'], string> = {
  'self-signed':
    'Self-signed certificate, made by the server. It is renewed automatically {days} days before it expires. Browsers warn about it until you use a certificate of your own CA.',
  uploaded: 'Own certificate. Request a new one before it expires: it is not renewed automatically.',
  files:
    'Certificate from the files in TLS_CERT and TLS_KEY. It is reloaded when the files change and cannot be changed here.',
};

const download = (text: string, name: string) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/x-pem-file' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

/** The certificate the server itself answers with, and the ways to replace it. */
function ServerCertificate() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useQuery({
    queryKey: ['server-certificate'],
    queryFn: () => api<ServerCert>('/api/admin/server-certificate'),
  });
  const [form, setForm] = useState<{
    commonName: string;
    altNames: string;
    organization: string;
    unit: string;
    locality: string;
    state: string;
    country: string;
  } | null>(null);
  const [upload, setUpload] = useState<{ certificate: string; key: string; withKey: boolean } | null>(null);
  const done = (r: ServerCert) => qc.setQueryData(['server-certificate'], r);
  const csr = useMutation({
    mutationFn: () =>
      api<ServerCert>('/api/admin/server-certificate/csr', { body: { ...form, altNames: form!.altNames } }),
    onSuccess: (r) => {
      done(r);
      setForm(null);
    },
    onError: toast.error,
  });
  const cancel = useMutation({
    mutationFn: () => api<ServerCert>('/api/admin/server-certificate/csr', { method: 'DELETE' }),
    onSuccess: done,
    onError: toast.error,
  });
  const install = useMutation({
    mutationFn: () =>
      api<ServerCert>('/api/admin/server-certificate', {
        body: { certificate: upload!.certificate, ...(upload!.withKey ? { key: upload!.key } : {}) },
      }),
    onSuccess: (r) => {
      done(r);
      setUpload(null);
      toast.ok(t('Certificate installed. Reload the page to see it in the browser.'));
    },
    onError: toast.error,
  });
  const selfSigned = useMutation({
    mutationFn: () => api<ServerCert>('/api/admin/server-certificate/self-signed', { body: {} }),
    onSuccess: done,
    onError: toast.error,
  });
  if (!data)
    return (
      <Card title={t('Server certificate')}>
        <Spinner />
      </Card>
    );
  const c = data.certificate,
    host = window.location.hostname;
  const readFile = async (f: File | undefined, field: 'certificate' | 'key') => {
    if (f && upload) setUpload({ ...upload, [field]: await f.text() });
  };

  return (
    <Card
      title={t('Server certificate')}
      actions={
        <a href="/api/admin/server-certificate/pem" download>
          <Button size="sm" icon={<Download className="size-4" />}>
            {t('Download')}
          </Button>
        </a>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {t('The server always answers with HTTPS.')}{' '}
          {t(SOURCE_TEXT[data.source]).replace('{days}', String(data.renewDays))}
        </p>
        <div className="rounded-lg border px-3 py-2.5 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{c.subject}</span>
            <Badge color={data.source === 'self-signed' ? 'amber' : 'green'}>
              {t(
                data.source === 'self-signed'
                  ? 'Self-signed'
                  : data.source === 'files'
                    ? 'From files'
                    : 'Own certificate',
              )}
            </Badge>
            {c.expired ? (
              <Badge color="red">{t('Expired')}</Badge>
            ) : (
              c.daysLeft < 30 && <Badge color="amber">{t('{n} days left').replace('{n}', String(c.daysLeft))}</Badge>
            )}
          </div>
          <div className="truncate text-xs text-zinc-500 dark:text-zinc-400" title={c.issuer}>
            {t('Issued by')} {c.issuer}
          </div>
          <div className="text-xs text-zinc-500 dark:text-zinc-400">
            {t('Names')}: {c.altNames.join(', ') || '—'}
          </div>
          <div className="text-xs text-zinc-500 dark:text-zinc-400">
            {t('Valid until')} {fmtDateTime(c.validTo)} ·{' '}
            <span className="font-mono" title={c.fingerprint}>
              SHA-256 {shortFp(c.fingerprint)}
            </span>
          </div>
          {!c.altNames.includes(host) && !c.altNames.some((n) => n.startsWith('*.') && host.endsWith(n.slice(1))) && (
            <div className="mt-1 flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
              <AlertTriangle className="size-3.5" />
              {t('The certificate is not made for {host}, the name you use right now.').replace('{host}', host)}
            </div>
          )}
        </div>

        {data.pending && (
          <div className="space-y-3 rounded-lg border border-brand-200 bg-brand-50/50 p-3 dark:border-brand-500/30 dark:bg-brand-500/5">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <KeyRound className="size-4 text-brand-600" />
              <span className="font-medium">{t('Open certificate request')}</span>
              <span className="text-xs text-zinc-500 dark:text-zinc-400">{fmtDateTime(data.pending.createdAt)}</span>
            </div>
            <div className="text-xs text-zinc-500 dark:text-zinc-400">
              {data.pending.subject} · {data.pending.altNames.join(', ')}
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {t(
                'Send the request to your certificate authority. When the signed certificate comes back, upload it here. The key was made on the server and never leaves it.',
              )}
            </p>
            <textarea
              className="input h-28 font-mono text-[11px]"
              readOnly
              value={data.pending.csr}
              onFocus={(e) => e.target.select()}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                icon={<Download className="size-4" />}
                onClick={() => download(data.pending!.csr, `${data.pending!.altNames[0] || 'server'}.csr`)}
              >
                {t('Download request')}
              </Button>
              <Button
                size="sm"
                icon={<Copy className="size-4" />}
                onClick={() => navigator.clipboard.writeText(data.pending!.csr).then(() => toast.ok(t('Copied')))}
              >
                {t('Copy')}
              </Button>
              <Button
                size="sm"
                variant="primary"
                icon={<Upload className="size-4" />}
                onClick={() => setUpload({ certificate: '', key: '', withKey: false })}
              >
                {t('Upload signed certificate')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                loading={cancel.isPending}
                onClick={async () => {
                  if (await ask(t('Discard the request and its key?'))) cancel.mutate();
                }}
              >
                {t('Discard')}
              </Button>
            </div>
          </div>
        )}

        {data.source !== 'files' && (
          <div className="flex flex-wrap gap-2">
            <Button
              icon={<KeyRound className="size-4" />}
              onClick={() =>
                setForm({
                  commonName: data.pending?.altNames[0] ?? (host === 'localhost' ? '' : host),
                  altNames: '',
                  organization: '',
                  unit: '',
                  locality: '',
                  state: '',
                  country: 'CH',
                })
              }
            >
              {t(data.pending ? 'New certificate request' : 'Create certificate request (CSR)')}
            </Button>
            <Button
              icon={<Upload className="size-4" />}
              onClick={() => setUpload({ certificate: '', key: '', withKey: true })}
            >
              {t('Upload certificate and key')}
            </Button>
            {data.source === 'uploaded' && (
              <Button
                variant="ghost"
                icon={<RefreshCw className="size-4" />}
                loading={selfSigned.isPending}
                onClick={async () => {
                  if (await ask(t('Replace the own certificate with a new self-signed one? Browsers will warn again.')))
                    selfSigned.mutate();
                }}
              >
                {t('Back to self-signed')}
              </Button>
            )}
          </div>
        )}
      </div>

      {form && (
        <Modal
          title={t('Create certificate request (CSR)')}
          onClose={() => setForm(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setForm(null)}>
                {t('Cancel')}
              </Button>
              <Button variant="primary" loading={csr.isPending} onClick={() => csr.mutate()}>
                {t('Create')}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <FormRow
              label={t('Host name (common name)')}
              hint={t('The name in the address bar, for example isms.example.com.')}
            >
              <input
                className="input"
                value={form.commonName}
                onChange={(e) => setForm({ ...form, commonName: e.target.value })}
                placeholder="isms.example.com"
              />
            </FormRow>
            <FormRow
              label={t('Further names')}
              hint={t('Optional, separated by commas: other host names or IP addresses the server is reached by.')}
            >
              <input
                className="input"
                value={form.altNames}
                onChange={(e) => setForm({ ...form, altNames: e.target.value })}
                placeholder="isms, 10.0.0.15"
              />
            </FormRow>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormRow label={t('Organisation')}>
                <input
                  className="input"
                  value={form.organization}
                  onChange={(e) => setForm({ ...form, organization: e.target.value })}
                />
              </FormRow>
              <FormRow label={t('Department')}>
                <input
                  className="input"
                  value={form.unit}
                  onChange={(e) => setForm({ ...form, unit: e.target.value })}
                />
              </FormRow>
              <FormRow label={t('Place')}>
                <input
                  className="input"
                  value={form.locality}
                  onChange={(e) => setForm({ ...form, locality: e.target.value })}
                />
              </FormRow>
              <FormRow label={t('Canton or state')}>
                <input
                  className="input"
                  value={form.state}
                  onChange={(e) => setForm({ ...form, state: e.target.value })}
                />
              </FormRow>
              <FormRow label={t('Country')} hint={t('Two letters, for example CH.')}>
                <input
                  className="input w-20 uppercase"
                  maxLength={2}
                  value={form.country}
                  onChange={(e) => setForm({ ...form, country: e.target.value })}
                />
              </FormRow>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {t(
                'An RSA key with 2048 bits is made on the server. The current certificate stays in use until the signed one is uploaded.',
              )}
            </p>
          </div>
        </Modal>
      )}

      {upload && (
        <Modal
          title={t(upload.withKey ? 'Upload certificate and key' : 'Upload signed certificate')}
          onClose={() => setUpload(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setUpload(null)}>
                {t('Cancel')}
              </Button>
              <Button
                variant="primary"
                loading={install.isPending}
                disabled={!upload.certificate || (upload.withKey && !upload.key)}
                onClick={() => install.mutate()}
              >
                {t('Install')}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <FormRow
              label={t('Certificate')}
              hint={t('PEM, with the intermediate certificates of the CA if you have them (.crt, .pem, .cer).')}
            >
              <div className="space-y-2">
                <input
                  type="file"
                  accept=".pem,.crt,.cer,.txt"
                  className="block text-sm"
                  onChange={(e) => readFile(e.target.files?.[0], 'certificate')}
                />
                <textarea
                  className="input h-28 font-mono text-[11px]"
                  placeholder="-----BEGIN CERTIFICATE-----"
                  value={upload.certificate}
                  onChange={(e) => setUpload({ ...upload, certificate: e.target.value })}
                />
              </div>
            </FormRow>
            {upload.withKey && (
              <FormRow label={t('Private key')} hint={t('PEM, without a password. It is stored on the server only.')}>
                <div className="space-y-2">
                  <input
                    type="file"
                    accept=".key,.pem,.txt"
                    className="block text-sm"
                    onChange={(e) => readFile(e.target.files?.[0], 'key')}
                  />
                  <textarea
                    className="input h-24 font-mono text-[11px]"
                    placeholder="-----BEGIN PRIVATE KEY-----"
                    value={upload.key}
                    onChange={(e) => setUpload({ ...upload, key: e.target.value })}
                  />
                </div>
              </FormRow>
            )}
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {t('The certificate is checked first and then used at once, without a restart.')}
            </p>
          </div>
        </Modal>
      )}
    </Card>
  );
}

type BackupFile = { name: string; size: number; createdAt: string; label: string; encrypted: boolean };
type Schedule = {
  id: string;
  name: string;
  frequency: 'hourly' | 'daily' | 'weekly' | 'monthly';
  time: string;
  weekday: number;
  dayOfMonth: number;
  keep: number;
  enabled: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastStatus: 'ok' | 'failed' | null;
  lastError: string | null;
  lastFile: string | null;
};
type BackupState = {
  location: {
    dir: string;
    configured: boolean;
    writable: boolean;
    sameDevice: boolean;
    free: number | null;
    total: number | null;
    error: string | null;
  };
  encrypted: boolean;
  backups: BackupFile[];
  schedules: Schedule[];
  timezone: string;
};

const bytes = (n: number) =>
  n >= 1024 ** 3
    ? `${(n / 1024 ** 3).toFixed(1)} GB`
    : n >= 1024 ** 2
      ? `${(n / 1024 ** 2).toFixed(1)} MB`
      : `${Math.max(1, Math.round(n / 1024))} KB`;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const clock = (time: string) => (getLocale() === 'de' ? time.replace(':', '.') : time);
const when = (s: Pick<Schedule, 'frequency' | 'time' | 'weekday' | 'dayOfMonth'>) =>
  s.frequency === 'hourly'
    ? t('Every hour at minute {m}').replace('{m}', s.time.slice(3))
    : s.frequency === 'daily'
      ? t('Every day at {time}').replace('{time}', clock(s.time))
      : s.frequency === 'weekly'
        ? t('Every {day} at {time}').replace('{day}', t(WEEKDAYS[s.weekday])).replace('{time}', clock(s.time))
        : t('On day {d} of every month at {time}')
            .replace('{d}', String(s.dayOfMonth))
            .replace('{time}', clock(s.time));

function Backups({ text }: { text: TextInput }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useQuery({
    queryKey: ['backups'],
    queryFn: () => api<BackupState>('/api/admin/backups'),
    refetchInterval: 30_000,
  });
  const [edit, setEdit] = useState<Partial<Schedule> | null>(null);
  const [restore, setRestore] = useState<{ file: BackupFile; password: string; confirm: boolean } | null>(null);
  const [restarting, setRestarting] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['backups'] });
  const now = useMutation({
    mutationFn: () => api<BackupFile>('/api/admin/backups', { body: {} }),
    onSuccess: (f) => {
      void refresh();
      toast.ok(`${t('Backup made')}: ${f.name}`);
    },
    onError: toast.error,
  });
  const del = useMutation({
    mutationFn: (name: string) => api(`/api/admin/backups/${encodeURIComponent(name)}`, { method: 'DELETE' }),
    onSuccess: refresh,
    onError: toast.error,
  });
  const upload = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return api<BackupFile>('/api/admin/backups/upload', { form });
    },
    onSuccess: (f) => {
      void refresh();
      toast.ok(`${t('Uploaded')}: ${f.name}`);
    },
    onError: toast.error,
  });
  const save = useMutation({
    mutationFn: (s: Partial<Schedule>) =>
      s.id
        ? api(`/api/admin/backup-schedules/${s.id}`, { method: 'PATCH', body: s })
        : api('/api/admin/backup-schedules', { body: s }),
    onSuccess: () => {
      void refresh();
      setEdit(null);
    },
    onError: toast.error,
  });
  const delSchedule = useMutation({
    mutationFn: (id: string) => api(`/api/admin/backup-schedules/${id}`, { method: 'DELETE' }),
    onSuccess: refresh,
    onError: toast.error,
  });
  const runNow = useMutation({
    mutationFn: (id: string) => api<Schedule>(`/api/admin/backup-schedules/${id}/run`, { body: {} }),
    onSuccess: (r) => {
      void refresh();
      if (r.lastStatus === 'failed') toast.error(new Error(r.lastError || t('Failed')));
      else toast.ok(t('Backup made'));
    },
    onError: toast.error,
  });
  const doRestore = useMutation({
    mutationFn: () =>
      api<{ restarting: boolean; safetyBackup: string | null; warnings: string[] }>(
        `/api/admin/backups/${encodeURIComponent(restore!.file.name)}/restore`,
        { body: { confirm: true, password: restore!.password || undefined } },
      ),
    onSuccess: (r) => {
      setRestore(null);
      r.warnings.forEach((w) => toast.error(new Error(t(w))));
      if (!r.restarting) {
        setRestarting('manual');
        return;
      }
      setRestarting('wait');
      // Wait until the server is gone and back, then sign in again: the restore ends all sessions.
      let down = false;
      const poll = setInterval(async () => {
        try {
          const res = await fetch('/healthz', { cache: 'no-store' });
          if (res.ok && down) {
            clearInterval(poll);
            window.location.href = '/login';
          } else if (!res.ok) down = true;
        } catch {
          down = true;
        }
      }, 1500);
    },
    onError: toast.error,
  });
  if (!data)
    return (
      <Card title={t('Backup')}>
        <Spinner />
      </Card>
    );
  const loc = data.location;

  if (restarting)
    return (
      <Card title={t('Restore')}>
        <div className="flex items-start gap-3 text-sm">
          <RotateCcw className="mt-0.5 size-5 shrink-0 animate-spin text-brand-600 [animation-duration:2s]" />
          <div>
            {restarting === 'wait'
              ? t(
                  'The backup was checked and the current state saved. The server restarts now to apply it. You will be taken to the sign-in page when it is back.',
                )
              : t('The backup was checked and is staged. Restart the container to apply it.')}
            <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
              {t(
                'If the server does not come back within a minute, start the container again. It needs a restart policy such as "unless-stopped" to restart on its own.',
              )}
            </p>
          </div>
        </div>
      </Card>
    );

  return (
    <>
      <Card title={t('Backup folder')}>
        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs">{loc.dir}</span>
            {loc.writable && loc.free !== null && (
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                {t('{free} free of {total}')
                  .replace('{free}', bytes(loc.free))
                  .replace('{total}', bytes(loc.total ?? 0))}
              </span>
            )}
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              · {t('Time zone')}: {data.timezone}
            </span>
          </div>
          {!loc.writable && (
            <div className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-red-800 dark:bg-red-500/10 dark:text-red-300">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              {t(
                'The folder is not writable. Mount a volume at {dir}, for example "./backup:/backup" in docker compose.',
              ).replace('{dir}', loc.dir)}
            </div>
          )}
          {loc.writable && loc.sameDevice && (
            <div className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              {t(
                'The backups are on the same disk as the data. If that disk is lost, the backups are lost too. Mount a separate volume and set BACKUP_DIR.',
              )}
            </div>
          )}
          <div className="grid gap-4 pt-1 sm:grid-cols-2">
            <FormRow
              label={t('Backup password')}
              hint={t(
                'Encrypts new backups (AES-256). Without it, a backup contains the secret key in readable form. Keep the password safe: an encrypted backup cannot be restored without it.',
              )}
            >
              {text('backup.password', {
                type: 'password',
                autoComplete: 'new-password',
                placeholder: t('No encryption'),
              })}
            </FormRow>
            <FormRow
              label={t('Mail on failure')}
              hint={t('Addresses that are told when a scheduled backup fails, separated by commas.')}
            >
              {text('backup.notify', { placeholder: 'it@example.com' })}
            </FormRow>
          </div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {t('Save the settings at the top after changing the password or the addresses.')}
          </p>
        </div>
      </Card>

      <Card
        title={t('Schedules')}
        actions={
          <Button
            size="sm"
            icon={<Plus className="size-4" />}
            onClick={() =>
              setEdit({
                name: t('Daily'),
                frequency: 'daily',
                time: '02:00',
                weekday: 1,
                dayOfMonth: 1,
                keep: 14,
                enabled: true,
              })
            }
          >
            {t('Add schedule')}
          </Button>
        }
      >
        <ul className="divide-y rounded-lg border">
          {data.schedules.map((sc) => (
            <li key={sc.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{sc.name}</span>
                  {!sc.enabled && <Badge>{t('Paused')}</Badge>}
                  {sc.lastStatus === 'failed' && (
                    <Badge color="red" title={sc.lastError ?? ''}>
                      {t('Last run failed')}
                    </Badge>
                  )}
                  {sc.lastStatus === 'ok' && <Badge color="green">{t('OK')}</Badge>}
                </div>
                <div className="text-xs text-zinc-500 dark:text-zinc-400">
                  {when(sc)} · {t('keeps {n}').replace('{n}', String(sc.keep))}
                  {sc.nextRunAt && ` · ${t('next')} ${fmtDateTime(sc.nextRunAt)}`}
                  {sc.lastRunAt && ` · ${t('last')} ${fmtDateTime(sc.lastRunAt)}`}
                </div>
                {sc.lastStatus === 'failed' && sc.lastError && (
                  <div className="text-xs text-red-600 dark:text-red-400">{sc.lastError}</div>
                )}
              </div>
              <Button
                size="sm"
                icon={<Play className="size-3.5" />}
                loading={runNow.isPending && runNow.variables === sc.id}
                onClick={() => runNow.mutate(sc.id)}
              >
                {t('Run now')}
              </Button>
              <button
                aria-label={t('Edit')}
                className="rounded p-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                onClick={() => setEdit(sc)}
              >
                <Pencil className="size-4" />
              </button>
              <button
                aria-label={t('Delete')}
                className="rounded p-1 text-zinc-400 hover:text-red-600"
                onClick={async () => {
                  if (await ask(t('Delete this schedule? Its backups stay.'))) delSchedule.mutate(sc.id);
                }}
              >
                <Trash2 className="size-4" />
              </button>
            </li>
          ))}
          {!data.schedules.length && (
            <li className="px-3 py-3 text-sm text-zinc-500 dark:text-zinc-400">
              {t('No schedule yet. Backups are only made by hand.')}
            </li>
          )}
        </ul>
      </Card>

      <Card
        title={t('Backups')}
        actions={
          <div className="flex gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium hover:bg-zinc-50 dark:hover:bg-zinc-800">
              <Upload className="size-4" />
              {upload.isPending ? t('Uploading…') : t('Upload')}
              <input
                type="file"
                accept=".gz,.enc,.tgz"
                className="sr-only"
                disabled={upload.isPending}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) upload.mutate(f);
                }}
              />
            </label>
            <Button
              size="sm"
              variant="primary"
              icon={<Archive className="size-4" />}
              loading={now.isPending}
              disabled={!loc.writable}
              onClick={() => now.mutate()}
            >
              {t('Back up now')}
            </Button>
          </div>
        }
      >
        <p className="mb-3 text-sm text-zinc-500 dark:text-zinc-400">
          {t(
            'A backup holds the database, the attachments, the secret key and the server certificate. Restoring one replaces all current data; the current state is backed up first.',
          )}
        </p>
        <ul className="divide-y rounded-lg border">
          {data.backups.map((f) => (
            <li key={f.name} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{fmtDateTime(f.createdAt)}</span>
                  <Badge>
                    {f.label === 'manual'
                      ? t('By hand')
                      : f.label === 'before-restore'
                        ? t('Before restore')
                        : f.label === 'uploaded'
                          ? t('Uploaded')
                          : f.label.replace(/-[a-f0-9]{6}$/, '')}
                  </Badge>
                  {f.encrypted && <Lock className="size-3.5 text-zinc-400" aria-label={t('Encrypted')} />}
                </div>
                <div className="truncate font-mono text-xs text-zinc-500 dark:text-zinc-400" title={f.name}>
                  {f.name} · {bytes(f.size)}
                </div>
              </div>
              <a
                href={`/api/admin/backups/${encodeURIComponent(f.name)}/download`}
                download
                aria-label={t('Download')}
                className="rounded p-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
              >
                <Download className="size-4" />
              </a>
              <Button
                size="sm"
                icon={<RotateCcw className="size-3.5" />}
                onClick={() => setRestore({ file: f, password: '', confirm: false })}
              >
                {t('Restore')}
              </Button>
              <button
                aria-label={t('Delete')}
                className="rounded p-1 text-zinc-400 hover:text-red-600"
                onClick={async () => {
                  if (await ask(t('Delete this backup for good?'))) del.mutate(f.name);
                }}
              >
                <Trash2 className="size-4" />
              </button>
            </li>
          ))}
          {!data.backups.length && (
            <li className="px-3 py-3 text-sm text-zinc-500 dark:text-zinc-400">{t('No backups yet.')}</li>
          )}
        </ul>
      </Card>

      {edit && (
        <Modal
          title={t(edit.id ? 'Edit schedule' : 'Add schedule')}
          onClose={() => setEdit(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setEdit(null)}>
                {t('Cancel')}
              </Button>
              <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(edit)}>
                {t('Save')}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <FormRow label={t('Name')}>
              <input
                className="input"
                value={edit.name ?? ''}
                onChange={(e) => setEdit({ ...edit, name: e.target.value })}
              />
            </FormRow>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormRow label={t('How often')}>
                <select
                  className="input"
                  value={edit.frequency}
                  onChange={(e) => setEdit({ ...edit, frequency: e.target.value as Schedule['frequency'] })}
                >
                  <option value="hourly">{t('Every hour')}</option>
                  <option value="daily">{t('Every day')}</option>
                  <option value="weekly">{t('Every week')}</option>
                  <option value="monthly">{t('Every month')}</option>
                </select>
              </FormRow>
              <FormRow label={t(edit.frequency === 'hourly' ? 'Minute' : 'Time')}>
                <input
                  className="input"
                  type="time"
                  value={edit.time}
                  onChange={(e) => setEdit({ ...edit, time: e.target.value })}
                />
              </FormRow>
              {edit.frequency === 'weekly' && (
                <FormRow label={t('Day')}>
                  <select
                    className="input"
                    value={edit.weekday}
                    onChange={(e) => setEdit({ ...edit, weekday: Number(e.target.value) })}
                  >
                    {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                      <option key={d} value={d}>
                        {t(WEEKDAYS[d])}
                      </option>
                    ))}
                  </select>
                </FormRow>
              )}
              {edit.frequency === 'monthly' && (
                <FormRow label={t('Day of the month')}>
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={28}
                    value={edit.dayOfMonth}
                    onChange={(e) => setEdit({ ...edit, dayOfMonth: Number(e.target.value) })}
                  />
                </FormRow>
              )}
              <FormRow label={t('Backups to keep')} hint={t('Older ones of this schedule are deleted.')}>
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={1000}
                  value={edit.keep}
                  onChange={(e) => setEdit({ ...edit, keep: Number(e.target.value) })}
                />
              </FormRow>
            </div>
            <Toggle checked={!!edit.enabled} onChange={(v) => setEdit({ ...edit, enabled: v })} label={t('Active')} />
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {edit.frequency && edit.time && when(edit as Schedule)} · {t('Time zone')}: {data.timezone}
            </p>
          </div>
        </Modal>
      )}

      {restore && (
        <Modal
          title={t('Restore backup')}
          onClose={() => setRestore(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setRestore(null)}>
                {t('Cancel')}
              </Button>
              <Button
                variant="danger"
                loading={doRestore.isPending}
                disabled={!restore.confirm}
                onClick={() => doRestore.mutate()}
              >
                {t('Restore')}
              </Button>
            </>
          }
        >
          <div className="space-y-4 text-sm">
            <div className="rounded-lg border px-3 py-2">
              <div className="font-medium">{fmtDateTime(restore.file.createdAt)}</div>
              <div className="font-mono text-xs text-zinc-500 dark:text-zinc-400">{restore.file.name}</div>
            </div>
            <p>
              {t(
                'All records, settings, users, attachments and the audit log are replaced by the state of this backup. Everybody is signed out. The current state is backed up first, so this can be undone.',
              )}
            </p>
            {restore.file.encrypted && (
              <FormRow
                label={t('Backup password')}
                hint={data.encrypted ? t('Leave empty to use the saved backup password.') : undefined}
              >
                <input
                  className="input"
                  type="password"
                  autoComplete="off"
                  value={restore.password}
                  onChange={(e) => setRestore({ ...restore, password: e.target.value })}
                />
              </FormRow>
            )}
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={restore.confirm}
                onChange={(e) => setRestore({ ...restore, confirm: e.target.checked })}
              />
              <span>{t('I want to replace the current data with this backup.')}</span>
            </label>
          </div>
        </Modal>
      )}
    </>
  );
}

type Conn = {
  id: string;
  name: string;
  baseUrl: string;
  authType: string;
  headers: { name: string; value: string }[];
  username: string;
  headerName: string;
  hasSecret: boolean;
};

function HttpConnections() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useQuery({
    queryKey: ['admin-http-connections'],
    queryFn: () => api<Conn[]>('/api/admin/http-connections'),
  });
  const [edit, setEdit] = useState<
    (Partial<Conn> & { token?: string; password?: string; headerValue?: string }) | null
  >(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['admin-http-connections'] });
    void qc.invalidateQueries({ queryKey: ['http-connections'] });
  };
  const save = useMutation({
    mutationFn: () =>
      edit!.id
        ? api(`/api/admin/http-connections/${edit!.id}`, { method: 'PUT', body: edit })
        : api('/api/admin/http-connections', { body: edit }),
    onSuccess: () => {
      refresh();
      setEdit(null);
      toast.ok(t('Saved'));
    },
    onError: toast.error,
  });
  const del = useMutation({
    mutationFn: (id: string) => api(`/api/admin/http-connections/${id}`, { method: 'DELETE' }),
    onSuccess: refresh,
    onError: toast.error,
  });
  const AUTH: Record<string, string> = {
    none: 'No authentication',
    bearer: 'Bearer token',
    basic: 'User name and password',
    header: 'Key in a header',
  };
  // The server keeps a stored secret only while the address stays the same, apart from slashes at its end.
  const stored = data?.find((c) => c.id === edit?.id);
  const moved = !!stored?.hasSecret && (edit?.baseUrl ?? '').trim().replace(/\/+$/, '') !== stored.baseUrl;
  const secretPlaceholder = stored?.hasSecret && !moved ? t('Stored. Leave empty to keep it.') : '';
  const secretHint = moved ? t('The address has changed, so this must be entered again.') : undefined;
  return (
    <Card
      title={t('HTTP connections')}
      actions={
        <Button
          size="sm"
          icon={<Plus className="size-4" />}
          onClick={() => setEdit({ name: '', baseUrl: 'https://', authType: 'bearer', headers: [] })}
        >
          {t('Add connection')}
        </Button>
      }
    >
      <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
        {t(
          'Any API that KPIs read from or workflow steps call. The connection keeps the address and the credentials, encrypted. People who build KPIs and workflows pick the connection and never see the secret, and it is only sent to this address.',
        )}
      </p>
      <ul className="divide-y rounded-lg border">
        {(data ?? []).map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
            <div className="min-w-0 flex-1">
              <div className="font-medium">{c.name}</div>
              <div className="truncate font-mono text-xs text-zinc-500 dark:text-zinc-400">{c.baseUrl}</div>
            </div>
            <Badge>{t(AUTH[c.authType] ?? c.authType)}</Badge>
            <button
              aria-label={t('Edit')}
              className="rounded p-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
              onClick={() => setEdit(c)}
            >
              <Pencil className="size-4" />
            </button>
            <button
              aria-label={t('Delete')}
              className="rounded p-1 text-zinc-400 hover:text-red-600"
              onClick={async () => {
                if (await ask(t('Delete this connection? KPIs and workflow steps that use it stop working.')))
                  del.mutate(c.id);
              }}
            >
              <Trash2 className="size-4" />
            </button>
          </li>
        ))}
        {!data?.length && (
          <li className="px-3 py-3 text-sm text-zinc-500 dark:text-zinc-400">{t('No connection yet.')}</li>
        )}
      </ul>
      {edit && (
        <Modal
          title={t(edit.id ? 'Edit connection' : 'Add connection')}
          onClose={() => setEdit(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setEdit(null)}>
                {t('Cancel')}
              </Button>
              <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
                {t('Save')}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <FormRow label={t('Name')}>
              <input
                className="input"
                placeholder="Jira"
                value={edit.name ?? ''}
                onChange={(e) => setEdit({ ...edit, name: e.target.value })}
              />
            </FormRow>
            <FormRow
              label={t('Base address')}
              hint={t('Requests add their path to it, for example https://jira.example.ch/rest/api/2')}
            >
              <input
                className="input font-mono text-xs"
                value={edit.baseUrl ?? ''}
                onChange={(e) => setEdit({ ...edit, baseUrl: e.target.value })}
              />
            </FormRow>
            <FormRow label={t('Authentication')}>
              <select
                className="input"
                value={edit.authType}
                onChange={(e) => setEdit({ ...edit, authType: e.target.value })}
              >
                {Object.entries(AUTH).map(([k, v]) => (
                  <option key={k} value={k}>
                    {t(v)}
                  </option>
                ))}
              </select>
            </FormRow>
            {edit.authType === 'bearer' && (
              <FormRow label={t('Token')} hint={secretHint}>
                <input
                  className="input"
                  type="password"
                  autoComplete="off"
                  placeholder={secretPlaceholder}
                  value={edit.token ?? ''}
                  onChange={(e) => setEdit({ ...edit, token: e.target.value })}
                />
              </FormRow>
            )}
            {edit.authType === 'basic' && (
              <div className="grid gap-4 sm:grid-cols-2">
                <FormRow label={t('User name')}>
                  <input
                    className="input"
                    autoComplete="off"
                    value={edit.username ?? ''}
                    onChange={(e) => setEdit({ ...edit, username: e.target.value })}
                  />
                </FormRow>
                <FormRow label={t('Password')} hint={secretHint}>
                  <input
                    className="input"
                    type="password"
                    autoComplete="off"
                    placeholder={secretPlaceholder}
                    value={edit.password ?? ''}
                    onChange={(e) => setEdit({ ...edit, password: e.target.value })}
                  />
                </FormRow>
              </div>
            )}
            {edit.authType === 'header' && (
              <div className="grid gap-4 sm:grid-cols-2">
                <FormRow label={t('Header')}>
                  <input
                    className="input font-mono text-xs"
                    placeholder="X-API-Key"
                    value={edit.headerName ?? ''}
                    onChange={(e) => setEdit({ ...edit, headerName: e.target.value })}
                  />
                </FormRow>
                <FormRow label={t('Key')} hint={secretHint}>
                  <input
                    className="input"
                    type="password"
                    autoComplete="off"
                    placeholder={secretPlaceholder}
                    value={edit.headerValue ?? ''}
                    onChange={(e) => setEdit({ ...edit, headerValue: e.target.value })}
                  />
                </FormRow>
              </div>
            )}
            <div>
              <div className="label">{t('Headers for every request')}</div>
              <div className="space-y-2">
                {(edit.headers ?? []).map((h, i) => (
                  <div key={i} className="flex gap-2">
                    <input
                      className="input w-48 font-mono text-xs"
                      placeholder="Accept"
                      value={h.name}
                      onChange={(e) =>
                        setEdit({
                          ...edit,
                          headers: edit.headers!.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)),
                        })
                      }
                    />
                    <input
                      className="input font-mono text-xs"
                      placeholder="application/json"
                      value={h.value}
                      onChange={(e) =>
                        setEdit({
                          ...edit,
                          headers: edit.headers!.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)),
                        })
                      }
                    />
                    <button
                      type="button"
                      aria-label={t('Remove')}
                      className="rounded p-2 text-zinc-400 hover:text-red-600"
                      onClick={() => setEdit({ ...edit, headers: edit.headers!.filter((_, j) => j !== i) })}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                ))}
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Plus className="size-3.5" />}
                  onClick={() => setEdit({ ...edit, headers: [...(edit.headers ?? []), { name: '', value: '' }] })}
                >
                  {t('Add header')}
                </Button>
              </div>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {t('An internal certificate authority for this address can be added under Certificates.')}
            </p>
          </div>
        </Modal>
      )}
    </Card>
  );
}

// The settings as the server describes them: no second copy to keep in step.
type People = Approvers;
type DocSettings = Settings['documents'];
type FlowSettings = Settings['protectionFlow'];

/** Which level of the protection scale processes (BIA) and processing activities ask of the assets they depend on. */
function ProtectionFlowSettings({
  value,
  levels,
  onChange,
}: {
  value: FlowSettings;
  levels: { value: number; label: { en: string; de: string } }[];
  onChange: (v: FlowSettings) => void;
}) {
  const pick = (v: number, set: (n: number) => void, label: string) => (
    <select className="input w-auto" aria-label={label} value={v} onChange={(e) => set(Number(e.target.value))}>
      <option value={0}>{t('none')}</option>
      {levels.map((l) => (
        <option key={l.value} value={l.value}>
          {l.value} {L(l.label)}
        </option>
      ))}
    </select>
  );
  const crit: [keyof FlowSettings['criticality'], string][] = [
    ['low', t('Low')],
    ['medium', t('Medium')],
    ['high', t('High')],
    ['critical', t('Critical')],
  ];
  return (
    <Card
      title={t('Protection needs that flow')}
      actions={
        value.rto.length < 8 && (
          <Button
            size="sm"
            icon={<Plus className="size-3.5" />}
            onClick={() => onChange({ ...value, rto: [...value.rto, { hours: 8, level: levels.length }] })}
          >
            {t('RTO threshold')}
          </Button>
        )
      }
    >
      <div className="space-y-5 text-sm">
        <p className="text-zinc-600 dark:text-zinc-400">
          {t(
            'Processes (business impact analyses) and processing activities pass their need on to the assets they depend on, and an asset to the assets it depends on (maximum principle, BSI 200-2). An asset shows the derived need next to the one set; the value set is never overwritten.',
          )}
        </p>
        <div>
          <div className="label mb-2">{t('Availability from a business impact analysis')}</div>
          <div className="flex flex-wrap gap-3">
            {crit.map(([k, label]) => (
              <label key={k} className="flex items-center gap-2">
                {label}
                {pick(
                  value.criticality[k],
                  (n) => onChange({ ...value, criticality: { ...value.criticality, [k]: n } }),
                  label,
                )}
              </label>
            ))}
          </div>
          <ul className="mt-3 space-y-2">
            {value.rto.map((r, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2">
                <span>{t('RTO of at most')}</span>
                <input
                  className="input w-20"
                  type="number"
                  min={1}
                  aria-label={t('Hours')}
                  value={r.hours}
                  onChange={(e) =>
                    onChange({
                      ...value,
                      rto: value.rto.map((x, n) => (n === i ? { ...x, hours: Number(e.target.value) } : x)),
                    })
                  }
                />
                <span>{t('hours: at least')}</span>
                {pick(
                  r.level,
                  (lv) => onChange({ ...value, rto: value.rto.map((x, n) => (n === i ? { ...x, level: lv } : x)) }),
                  t('Level'),
                )}
                <button
                  aria-label={t('Delete')}
                  className="rounded p-1.5 text-zinc-400 hover:text-red-600"
                  onClick={() => onChange({ ...value, rto: value.rto.filter((_, n) => n !== i) })}
                >
                  <Trash2 className="size-4" />
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            {t('The highest level counts: from the criticality, or from any RTO threshold the process meets.')}
          </p>
        </div>
        <div>
          <div className="label mb-2">{t('From a processing activity')}</div>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            <label className="flex items-center gap-2">
              {t('Confidentiality, sensitive personal data')}
              {pick(value.sensitive, (n) => onChange({ ...value, sensitive: n }), t('Sensitive personal data'))}
            </label>
            <label className="flex items-center gap-2">
              {t('Confidentiality, other personal data')}
              {pick(value.personal, (n) => onChange({ ...value, personal: n }), t('Other personal data'))}
            </label>
            <label className="flex items-center gap-2">
              {t('Integrity')}
              {pick(value.integrity, (n) => onChange({ ...value, integrity: n }), t('Integrity'))}
            </label>
          </div>
        </div>
      </div>
    </Card>
  );
}

/** Document control: who reviews and who approves, per document type, and how a d.3 source document is treated. */
function DocumentSettings({ value, onChange }: { value: DocSettings; onChange: (v: DocSettings) => void }) {
  const { meta, directory } = useApp();
  const types = [
    { value: '*', label: t('All types') },
    ...(meta.modules.find((m) => m.key === 'policies')?.fields.find((f) => f.key === 'doc_type')?.options ?? []).map(
      (o) => ({ value: o.value, label: L(o.label) }),
    ),
  ];
  const [type, setType] = useState('*');
  const people = (k: 'reviewers' | 'approvers'): People => value[k][type] ?? { users: [], groups: [] };
  const put = (k: 'reviewers' | 'approvers', p: People) => {
    const next = { ...value[k] };
    if (p.users.length || p.groups.length)
      next[type] = k === 'approvers' && p.all ? p : { users: p.users, groups: p.groups };
    else delete next[type];
    onChange({ ...value, [k]: next });
  };
  const named = (k: 'reviewers' | 'approvers', key: string) => {
    const p = value[k][key];
    return p ? p.users.length + p.groups.length : 0;
  };
  return (
    <Card title={t('Documents')}>
      <div className="space-y-4">
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {t(
            'Policies are approved through document control: a draft is reviewed, approved by somebody with the permission "Policies: approve, retire and confirm" who did not write it, and published as a version that cannot change.',
          )}
        </p>
        <FormRow label={t('Document type')}>
          <select className="input w-auto" value={type} onChange={(e) => setType(e.target.value)}>
            {types.map((x) => (
              <option key={x.value} value={x.value}>
                {x.label}
                {named('reviewers', x.value) + named('approvers', x.value) ? ' •' : ''}
              </option>
            ))}
          </select>
        </FormRow>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          {t(
            'A type without its own setting uses the one of "All types". Without reviewers a draft goes straight to approval; without approvers everyone with the permission may approve.',
          )}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          {(['reviewers', 'approvers'] as const).map((k) => (
            <div key={k} className="space-y-2">
              <div className="label">{t(k === 'reviewers' ? 'Reviewers' : 'Approvers')}</div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">{t('Users')}</p>
              <MultiSelect
                options={directory.users.map((u) => ({ id: u.id, name: u.name }))}
                value={people(k).users}
                onChange={(users) => put(k, { ...people(k), users })}
              />
              <p className="text-xs text-zinc-500 dark:text-zinc-400">{t('Groups')}</p>
              <MultiSelect
                options={directory.groups}
                value={people(k).groups}
                onChange={(groups) => put(k, { ...people(k), groups })}
              />
              {k === 'approvers' && people(k).users.length + people(k).groups.length > 1 && (
                <div className="space-y-1 pt-1">
                  <div className="flex flex-wrap gap-4 text-sm">
                    <label className="flex items-center gap-2">
                      <input
                        type="radio"
                        checked={!people(k).all}
                        onChange={() => put(k, { ...people(k), all: false })}
                      />
                      {t('One of them approves')}
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="radio"
                        checked={!!people(k).all}
                        onChange={() => put(k, { ...people(k), all: true })}
                      />
                      {t('All of them approve')}
                    </label>
                  </div>
                  {people(k).all && (
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {t(
                        'Every user named and one member of every group named approves. The version is published with the last approval; the first approver sets its number, note and date, the others confirm them.',
                      )}
                    </p>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
        <div className="space-y-3 border-t pt-4">
          <Toggle
            checked={value.selfApproval}
            onChange={(v) => onChange({ ...value, selfApproval: v })}
            label={t('The last author may approve their own document (small teams)')}
          />
          <Toggle
            checked={value.checkSource}
            onChange={(v) => onChange({ ...value, checkSource: v })}
            label={t('At approval, check the d.3 source document: same version and released')}
          />
          <Toggle
            checked={value.freezeSource}
            onChange={(v) => onChange({ ...value, freezeSource: v })}
            label={t('Keep a copy of the d.3 file with each published version')}
          />
          <FormRow
            label={t('d.3 states that count as released')}
            hint={t(
              'One per line, as d.3 shows them. Case does not matter. A source document in any other state blocks the approval unless the approver gives a reason.',
            )}
          >
            <ReleasedStates
              value={value.releasedStates}
              onChange={(releasedStates) => onChange({ ...value, releasedStates })}
            />
          </FormRow>
        </div>
      </div>
    </Card>
  );
}

/** Edited as text and handed on as a list; empty lines are dropped when saved. */
function ReleasedStates({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState(value.join('\n'));
  return (
    <textarea
      className="input max-w-sm font-mono text-xs"
      rows={4}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(
          e.target.value
            .split('\n')
            .map((x) => x.trim())
            .filter(Boolean),
        );
      }}
    />
  );
}
