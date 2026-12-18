import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Download, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { api } from '../api';
import { applyBranding } from '../branding';
import { t, fmtDateTime } from '../i18n';
import { useApp } from '../app-context';
import { Badge, Button, Card, FormRow, Modal, PageHeader, Spinner, Toggle, cx, useToast } from '../components/ui';

export function CopyField({ value, mono = true }: { value: string; mono?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex gap-2">
      <input className={cx('input', mono && 'font-mono text-xs')} readOnly value={value} onFocus={(e) => e.target.select()} />
      <Button icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />} onClick={() => { navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{t(copied ? 'Copied' : 'Copy')}</Button>
    </div>
  );
}

const TABS = [['general', 'General'], ['branding', 'Branding'], ['sso', 'Single sign-on'], ['scim', 'Provisioning (SCIM)'], ['mail', 'Mail'], ['ai', 'AI assistant'], ['integrations', 'Integrations']] as const;

export function AdminSettings() {
  const { me, directory } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('general');
  const { data } = useQuery({ queryKey: ['settings'], queryFn: () => api<any>('/api/admin/settings') });
  const tokens = useQuery({ queryKey: ['scim-tokens'], queryFn: () => api<any[]>('/api/admin/scim-tokens') });
  const outbox = useQuery({ queryKey: ['outbox'], queryFn: () => api<any[]>('/api/admin/outbox'), enabled: tab === 'mail' });
  const [s, setS] = useState<any>(null);
  const [newToken, setNewToken] = useState('');
  const [testTo, setTestTo] = useState(me.email);
  useEffect(() => { if (data) setS(structuredClone(data.settings)); }, [data]);
  const save = useMutation({ mutationFn: () => api('/api/admin/settings', { method: 'PUT', body: s }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['settings'] }); qc.invalidateQueries({ queryKey: ['auth-config'] }); qc.invalidateQueries({ queryKey: ['integrations'] }); toast.ok(t('Saved')); }, onError: toast.error });
  const test = useMutation({ mutationFn: async () => { await api('/api/admin/settings', { method: 'PUT', body: s }); return api<any>('/api/admin/settings/test-mail', { body: { to: testTo } }); }, onSuccess: (r) => toast.ok(`${t('Sent')}: ${r.to}`), onError: toast.error });
  const testAi = useMutation({ mutationFn: async () => { await api('/api/admin/settings', { method: 'PUT', body: s }); return api<any>('/api/admin/settings/test-ai', { body: {} }); }, onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['integrations'] }); toast.ok(`${t('Connection works')}: ${r.model}`); }, onError: toast.error });
  const testIntegration = useMutation({ mutationFn: async (source: string) => { await api('/api/admin/settings', { method: 'PUT', body: s }); return api<any>('/api/admin/settings/test-integration', { body: { source } }); }, onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['integrations'] }); toast.ok(r.message); }, onError: toast.error });
  const createToken = useMutation({ mutationFn: () => api<any>('/api/admin/scim-tokens', { body: { name: `SCIM ${new Date().toISOString().slice(0, 10)}` } }), onSuccess: (r) => { setNewToken(r.token); qc.invalidateQueries({ queryKey: ['scim-tokens'] }); }, onError: toast.error });
  const revoke = useMutation({ mutationFn: (id: string) => api(`/api/admin/scim-tokens/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['scim-tokens'] }), onError: toast.error });
  if (!s || !data) return <Spinner />;
  const set = (path: string, v: any) => { const next = structuredClone(s); const keys = path.split('.'); const last = keys.pop()!; keys.reduce((o, k) => o[k], next)[last] = v; setS(next); };
  const text = (path: string, props: any = {}) => <input className="input" value={path.split('.').reduce((o, k) => o[k], s) ?? ''} onChange={(e) => set(path, props.type === 'number' ? Number(e.target.value) : e.target.value)} {...props} />;

  return (
    <>
      <PageHeader title={t('Settings')} actions={<><a href="/api/admin/backup" download><Button icon={<Download className="size-4" />}>{t('Download backup')}</Button></a><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>{t('Save')}</Button></>} />
      <div className="mb-5 flex gap-1 overflow-x-auto border-b">
        {TABS.map(([k, label]) => <button key={k} onClick={() => setTab(k)} className={cx('-mb-px border-b-2 px-3.5 py-2 text-sm whitespace-nowrap', tab === k ? 'border-brand-600 font-medium text-brand-700 dark:text-brand-300' : 'border-transparent text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200')}>{t(label)}</button>)}
      </div>
      <div className="max-w-3xl space-y-6">
        {tab === 'general' && (
          <Card>
            <div className="space-y-4">
              <FormRow label={t('Organisation name')} hint="Shown on the sign-in page, in mails and on supplier forms.">{text('general.orgName')}</FormRow>
              <FormRow label={t('Default language')}><select className="input sm:w-1/2" value={s.general.locale} onChange={(e) => set('general.locale', e.target.value)}><option value="en">English</option><option value="de">Deutsch</option></select></FormRow>
              <FormRow label="Public URL" hint="Set with the BASE_URL environment variable. Used in mails, supplier links and single sign-on."><input className="input font-mono text-xs" readOnly value={data.baseUrl} /></FormRow>
            </div>
          </Card>
        )}
        {tab === 'branding' && (
          <Card>
            <div className="space-y-5">
              <FormRow label={t('Logo')} hint={t('PNG, JPEG, WebP or SVG, below 300 KB. Shown in the navigation, on the sign-in page, on pages for suppliers and in reports.')}>
                <div className="flex flex-wrap items-center gap-4">
                  <div className="flex h-16 min-w-40 items-center justify-center rounded-lg border bg-white px-4">{s.branding.logo ? <img src={s.branding.logo} alt="" className="max-h-10 max-w-48 object-contain" /> : <span className="text-xs text-zinc-400">{t('No logo')}</span>}</div>
                  <label className="cursor-pointer rounded-lg border px-3 py-2 text-sm font-medium hover:bg-zinc-50 dark:hover:bg-zinc-800">{t('Choose file')}
                    <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="sr-only" onChange={(e) => {
                      const file = e.target.files?.[0]; e.target.value = '';
                      if (!file) return;
                      if (file.size > 290_000) { toast.error(new Error(t('The logo is too large. Use an image below 300 KB.'))); return; }
                      const reader = new FileReader(); reader.onload = () => set('branding.logo', String(reader.result)); reader.readAsDataURL(file);
                    }} />
                  </label>
                  {s.branding.logo && <Button variant="ghost" onClick={() => set('branding.logo', '')}>{t('Remove')}</Button>}
                </div>
              </FormRow>
              <FormRow label={t('Accent colour')} hint={t('Used for buttons, links and highlights across the site, in mails and in reports.')}>
                <div className="flex flex-wrap items-center gap-3">
                  <input type="color" aria-label={t('Accent colour')} className="h-10 w-14 cursor-pointer rounded-lg border bg-transparent p-1" value={s.branding.accent || '#4f46e5'} onChange={(e) => { set('branding.accent', e.target.value); applyBranding({ accent: e.target.value, logo: '' }); }} />
                  <input className="input w-32 font-mono" placeholder="#4f46e5" value={s.branding.accent} onChange={(e) => { set('branding.accent', e.target.value); if (/^#[0-9a-fA-F]{6}$/.test(e.target.value)) applyBranding({ accent: e.target.value, logo: '' }); }} />
                  {['#4f46e5', '#0f766e', '#b45309', '#be123c', '#1d4ed8', '#334155'].map((c) => <button key={c} type="button" aria-label={c} title={c} onClick={() => { set('branding.accent', c); applyBranding({ accent: c, logo: '' }); }} className="size-7 rounded-full border-2 border-white shadow ring-1 ring-zinc-300" style={{ background: c }} />)}
                </div>
              </FormRow>
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed p-4"><Button variant="primary">{t('Example button')}</Button><a className="text-sm font-medium text-brand-600 underline dark:text-brand-400">{t('Example link')}</a><span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">{t('Example label')}</span></div>
            </div>
          </Card>
        )}
        {tab === 'sso' && (
          <>
            <Card title="OpenID Connect" actions={<Toggle checked={s.auth.oidc.enabled} onChange={(v) => set('auth.oidc.enabled', v)} />}>
              <div className="space-y-4">
                <p className="text-sm text-zinc-500">Works with Microsoft Entra ID and any other OpenID Connect provider (Keycloak, Okta, Authentik, Google). Register a web application there and enter this redirect URI:</p>
                <CopyField value={data.redirectUri} />
                <FormRow label="Issuer" hint="Entra ID: https://login.microsoftonline.com/<tenant-id>/v2.0">{text('auth.oidc.issuer', { placeholder: 'https://login.microsoftonline.com/…/v2.0' })}</FormRow>
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormRow label="Client ID">{text('auth.oidc.clientId')}</FormRow>
                  <FormRow label="Client secret">{text('auth.oidc.clientSecret', { type: 'password', autoComplete: 'new-password' })}</FormRow>
                  <FormRow label="Scopes">{text('auth.oidc.scopes')}</FormRow>
                  <FormRow label="Groups claim" hint="Entra ID: add the groups claim to the ID token. Values are matched with the external ID or the name of a group.">{text('auth.oidc.groupsClaim')}</FormRow>
                  <FormRow label="Button label">{text('auth.oidc.buttonLabel')}</FormRow>
                  <FormRow label="Group for new users"><select className="input" value={s.auth.oidc.defaultGroupId} onChange={(e) => set('auth.oidc.defaultGroupId', e.target.value)}><option value="">{t('None')}</option>{directory.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></FormRow>
                </div>
                <Toggle checked={s.auth.oidc.autoProvision} onChange={(v) => set('auth.oidc.autoProvision', v)} label="Create users at their first sign-in" />
              </div>
            </Card>
            <Card title={t('Password')}>
              <Toggle checked={s.auth.localEnabled} onChange={(v) => set('auth.localEnabled', v)} label="Allow sign-in with email and password" />
              <p className="mt-2 text-sm text-zinc-500">Keep this on until single sign-on is tested. Without it, nobody can sign in if the identity provider is unreachable.</p>
            </Card>
          </>
        )}
        {tab === 'scim' && (
          <Card title="SCIM 2.0" actions={<Toggle checked={s.scim.enabled} onChange={(v) => set('scim.enabled', v)} />}>
            <div className="space-y-4">
              <p className="text-sm text-zinc-500">The identity provider creates, updates and disables users and groups here. In Entra ID: Enterprise application → Provisioning → Automatic, then enter the tenant URL and a secret token. Assign roles to the provisioned groups under Groups.</p>
              <FormRow label="Tenant URL"><CopyField value={data.scimUrl} /></FormRow>
              <div>
                <div className="mb-2 flex items-center justify-between"><span className="label mb-0">Secret tokens</span><Button size="sm" icon={<Plus className="size-3.5" />} loading={createToken.isPending} onClick={() => createToken.mutate()}>{t('Create token')}</Button></div>
                <ul className="divide-y rounded-lg border">
                  {(tokens.data || []).map((tk) => (
                    <li key={tk.id} className="flex items-center gap-3 px-3 py-2 text-sm"><span className="flex-1">{tk.name} <span className="font-mono text-xs text-zinc-500">{tk.prefix}…</span></span><span className="text-xs text-zinc-500">{tk.last_used_at ? fmtDateTime(tk.last_used_at) : t('Never')}</span><button aria-label={t('Revoke')} className="rounded p-1 text-zinc-400 hover:text-red-600" onClick={() => revoke.mutate(tk.id)}><Trash2 className="size-4" /></button></li>
                  ))}
                  {!tokens.data?.length && <li className="px-3 py-2 text-sm text-zinc-500">—</li>}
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
                  <FormRow label="Delivery"><select className="input" value={s.mail.transport} onChange={(e) => set('mail.transport', e.target.value)}><option value="none">Off</option><option value="smtp">SMTP</option><option value="graph">Exchange Online (Microsoft Graph)</option></select></FormRow>
                  <FormRow label="Sender address">{text('mail.from', { type: 'email', placeholder: 'isms@example.com' })}</FormRow>
                </div>
                {s.mail.transport === 'smtp' && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <FormRow label="Host">{text('mail.smtp.host')}</FormRow>
                    <div className="grid grid-cols-2 gap-3">
                      <FormRow label="Port">{text('mail.smtp.port', { type: 'number' })}</FormRow>
                      <FormRow label="Security"><select className="input" value={s.mail.smtp.security} onChange={(e) => set('mail.smtp.security', e.target.value)}><option value="starttls">STARTTLS</option><option value="tls">TLS (SMTPS)</option><option value="none">None</option></select></FormRow>
                    </div>
                    <FormRow label="User">{text('mail.smtp.user', { autoComplete: 'off' })}</FormRow>
                    <FormRow label={t('Password')}>{text('mail.smtp.password', { type: 'password', autoComplete: 'new-password' })}</FormRow>
                  </div>
                )}
                {s.mail.transport === 'graph' && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <p className="text-sm text-zinc-500 sm:col-span-2">Needs an app registration with the application permission <code>Mail.Send</code> and admin consent. Limit it to the sender mailbox with an application access policy.</p>
                    <FormRow label="Tenant ID">{text('mail.graph.tenantId')}</FormRow>
                    <FormRow label="Client ID">{text('mail.graph.clientId')}</FormRow>
                    <FormRow label="Client secret">{text('mail.graph.clientSecret', { type: 'password', autoComplete: 'new-password' })}</FormRow>
                    <FormRow label="Sender mailbox" hint="Defaults to the sender address.">{text('mail.graph.sender')}</FormRow>
                  </div>
                )}
                {s.mail.transport !== 'none' && (
                  <div className="flex flex-wrap items-end gap-2 border-t pt-4">
                    <div className="min-w-52 flex-1"><FormRow label={t('Send test mail')}><input className="input" type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} /></FormRow></div>
                    <Button loading={test.isPending} onClick={() => test.mutate()}>{t('Send test mail')}</Button>
                  </div>
                )}
              </div>
            </Card>
            <Card title="Outbox" pad={false}>
              <ul className="max-h-80 divide-y overflow-y-auto">
                {(outbox.data || []).map((m) => (
                  <li key={m.id} className="flex items-center gap-3 px-5 py-2.5 text-sm"><span className="w-32 shrink-0 text-xs text-zinc-500 tabular-nums">{fmtDateTime(m.created_at)}</span><span className="min-w-0 flex-1"><span className="block truncate">{m.subject}</span><span className="block truncate text-xs text-zinc-500">{m.recipient}{m.last_error ? ` · ${m.last_error}` : ''}</span></span><Badge color={m.status === 'sent' ? 'green' : m.status === 'failed' ? 'red' : 'amber'}>{m.status}</Badge></li>
                ))}
                {!outbox.data?.length && <li className="px-5 py-4 text-sm text-zinc-500">—</li>}
              </ul>
            </Card>
          </>
        )}
        {tab === 'ai' && (
          <Card title={t('AI assistant')}>
            <div className="space-y-4">
              <p className="text-sm text-zinc-600 dark:text-zinc-400">{t('Adds a menu to long text fields that rewrites, expands, shortens, translates or drafts text. Nothing is changed until the person accepts the suggestion.')}</p>
              <FormRow label={t('Provider')}>
                <select className="input sm:w-1/2" value={s.ai.provider} onChange={(e) => set('ai.provider', e.target.value)}>
                  <option value="none">{t('Off')}</option><option value="anthropic">Claude (Anthropic)</option><option value="openai">OpenAI</option><option value="openrouter">OpenRouter</option><option value="litellm">LiteLLM</option><option value="foundry">Microsoft Foundry (Azure)</option>
                </select>
              </FormRow>
              {s.ai.provider !== 'none' && (
                <>
                  <FormRow label={t('Address')} hint={s.ai.provider === 'foundry' ? t('Endpoint of your Foundry resource, for example https://my-resource.services.ai.azure.com') : s.ai.provider === 'litellm' ? t('Address of your LiteLLM proxy, for example https://litellm.example.ch/v1') : t('Leave empty for the standard address of the provider.')}>
                    {text('ai.baseUrl', { placeholder: s.ai.provider === 'foundry' ? 'https://my-resource.services.ai.azure.com' : s.ai.provider === 'litellm' ? 'https://litellm.example.ch/v1' : s.ai.provider === 'openrouter' ? 'https://openrouter.ai/api/v1' : s.ai.provider === 'openai' ? 'https://api.openai.com/v1' : 'https://api.anthropic.com' })}
                  </FormRow>
                  <FormRow label="API key">{text('ai.apiKey', { type: 'password', autoComplete: 'new-password' })}</FormRow>
                  <FormRow label={t(s.ai.provider === 'foundry' ? 'Deployment name' : 'Model')} hint={t(s.ai.provider === 'foundry' ? 'The name you gave the deployment in Foundry, not the model name.' : 'The model name as the provider spells it.')}>
                    {text('ai.model', { placeholder: s.ai.provider === 'anthropic' ? 'claude-opus-5-5' : s.ai.provider === 'openrouter' ? 'anthropic/claude-opus-5.5' : s.ai.provider === 'openai' ? 'gpt-…' : '' })}
                  </FormRow>
                  {s.ai.provider === 'foundry' && (
                    <FormRow label="API" hint={t('Automatic uses the Claude API when the deployment name contains "claude". Choose it by hand if your deployment is named differently.')}>
                      <select className="input sm:w-1/2" value={s.ai.foundryApi} onChange={(e) => set('ai.foundryApi', e.target.value)}>
                        <option value="auto">{t('Automatic')}</option><option value="openai">OpenAI-compatible (GPT, Llama, Mistral, …)</option><option value="anthropic">Claude</option>
                      </select>
                    </FormRow>
                  )}
                  <Toggle checked={s.ai.shareContext} onChange={(v) => set('ai.shareContext', v)} label={t('Send the other fields and links of the record as context')} />
                  <p className="text-xs text-zinc-500">{t('The text of the field, and with this switch the rest of the record, is sent to the provider. Choose a provider that your data protection rules allow.')}</p>
                  <div className="border-t pt-4"><Button loading={testAi.isPending} onClick={() => testAi.mutate()}>{t('Save and test')}</Button></div>
                </>
              )}
            </div>
          </Card>
        )}
        {tab === 'integrations' && (
          <>
            <Card title="Microsoft 365" actions={<Toggle checked={s.integrations.m365.enabled} onChange={(v) => set('integrations.m365.enabled', v)} />}>
              <div className="space-y-4">
                <p className="text-sm text-zinc-600 dark:text-zinc-400">{t('Lets KPIs read figures from Microsoft Graph, for example how many users have MFA or how many devices are compliant. Stellwerk only sends GET requests.')}</p>
                <FormRow label={t('Tenant ID')}>{text('integrations.m365.tenantId', { placeholder: '00000000-0000-0000-0000-000000000000' })}</FormRow>
                <FormRow label={t('Application (client) ID')}>{text('integrations.m365.clientId')}</FormRow>
                <FormRow label={t('Client secret')} hint={t('Register an app in Entra ID and grant it application permissions for what the KPIs read, for example AuditLog.Read.All, DeviceManagementManagedDevices.Read.All or SecurityEvents.Read.All, with admin consent.')}>{text('integrations.m365.clientSecret', { type: 'password', autoComplete: 'new-password' })}</FormRow>
                <div className="border-t pt-4"><Button loading={testIntegration.isPending && testIntegration.variables === 'm365'} onClick={() => testIntegration.mutate('m365')}>{t('Save and test')}</Button></div>
              </div>
            </Card>
            <Card title="d.velop documents (d.3)" actions={<Toggle checked={s.integrations.d3.enabled} onChange={(v) => set('integrations.d3.enabled', v)} />}>
              <div className="space-y-4">
                <p className="text-sm text-zinc-600 dark:text-zinc-400">{t('Lets people reference d.3 documents on any record. Works with a cloud tenant and with d.3one on your own servers.')}</p>
                <FormRow label={t('Address')} hint={t('Cloud: https://<tenant>.d-velop.cloud. On your own servers: the address of d.3one.')}>{text('integrations.d3.baseUrl', { placeholder: 'https://tenant.d-velop.cloud' })}</FormRow>
                <FormRow label="API key" hint={t('Created in d.velop under Configuration, Login options, API keys. Searches run with the rights of this user.')}>{text('integrations.d3.apiKey', { type: 'password', autoComplete: 'new-password' })}</FormRow>
                <FormRow label="Repository ID" hint={t('Leave empty to use the first repository. The test lists all of them.')}>{text('integrations.d3.repositoryId')}</FormRow>
                <div className="border-t pt-4"><Button loading={testIntegration.isPending && testIntegration.variables === 'd3'} onClick={() => testIntegration.mutate('d3')}>{t('Save and test')}</Button></div>
              </div>
            </Card>
            <Card title="TOPdesk" actions={<Toggle checked={s.integrations.topdesk.enabled} onChange={(v) => set('integrations.topdesk.enabled', v)} />}>
              <div className="space-y-4">
                <p className="text-sm text-zinc-600 dark:text-zinc-400">{t('Lets people reference TOPdesk assets and tickets on any record.')}</p>
                <FormRow label={t('Address')}>{text('integrations.topdesk.baseUrl', { placeholder: 'https://company.topdesk.net' })}</FormRow>
                <FormRow label={t('Operator login')}>{text('integrations.topdesk.username', { autoComplete: 'off' })}</FormRow>
                <FormRow label={t('Application password')} hint={t('Created in TOPdesk under My settings. The operator needs read access to the REST API, asset management and incidents.')}>{text('integrations.topdesk.password', { type: 'password', autoComplete: 'new-password' })}</FormRow>
                <div className="border-t pt-4"><Button loading={testIntegration.isPending && testIntegration.variables === 'topdesk'} onClick={() => testIntegration.mutate('topdesk')}>{t('Save and test')}</Button></div>
              </div>
            </Card>
          </>
        )}
      </div>
      {newToken && (
        <Modal title="SCIM token" onClose={() => setNewToken('')} footer={<Button variant="primary" onClick={() => setNewToken('')}>{t('Close')}</Button>}>
          <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">Copy the token now. It is not shown again.</p>
          <CopyField value={newToken} />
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
  const { data } = useQuery({ queryKey: ['audit', q, offset], queryFn: () => api<any>(`/api/admin/audit?limit=100&offset=${offset}&search=${encodeURIComponent(q)}`) });
  const verify = useMutation({ mutationFn: () => api<any>('/api/admin/audit/verify'), onSuccess: (r) => (r.ok ? toast.ok(`OK · ${r.entries}`) : toast.error(new Error(`Chain broken at entry ${r.brokenAt}`))), onError: toast.error });
  return (
    <>
      <PageHeader title={t('Audit log')} subtitle="Every change is recorded. Each entry carries the hash of the one before it, so later changes to the log are detectable." actions={<Button icon={<ShieldCheck className="size-4" />} loading={verify.isPending} onClick={() => verify.mutate()}>{t('Verify integrity')}</Button>} />
      <Card pad={false}>
        <form className="border-b p-3" onSubmit={(e) => { e.preventDefault(); setOffset(0); setQ(search); }}><input className="input max-w-sm" placeholder={t('Search records…')} value={search} onChange={(e) => setSearch(e.target.value)} /></form>
        {!data ? <Spinner /> : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="border-b bg-zinc-50/60 dark:bg-zinc-800/30"><tr><th className="th">{t('Time')}</th><th className="th">{t('Actor')}</th><th className="th">{t('Action')}</th><th className="th">{t('Summary')}</th><th className="th">IP</th></tr></thead>
              <tbody className="divide-y">
                {data.items.map((a: any) => (
                  <tr key={a.seq} title={a.hash}><td className="td whitespace-nowrap text-zinc-500 tabular-nums">{fmtDateTime(a.ts)}</td><td className="td whitespace-nowrap">{a.actor}</td><td className="td font-mono text-xs whitespace-nowrap">{a.action}</td><td className="td max-w-md truncate text-zinc-600 dark:text-zinc-400">{a.summary}</td><td className="td font-mono text-xs text-zinc-500">{a.ip}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && <div className="flex items-center justify-between border-t px-4 py-2.5 text-xs text-zinc-500"><span className="tabular-nums">{offset + 1}–{Math.min(offset + 100, data.total)} {t('of')} {data.total}</span><div className="flex gap-2"><Button size="sm" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 100))}>{t('Previous')}</Button><Button size="sm" disabled={offset + 100 >= data.total} onClick={() => setOffset(offset + 100)}>{t('Next')}</Button></div></div>}
      </Card>
    </>
  );
}
