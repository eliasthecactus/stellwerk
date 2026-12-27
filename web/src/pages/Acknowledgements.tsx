import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, BellRing, CheckCircle2, Download, Plus, Printer, ShieldCheck, UserPlus, X } from 'lucide-react';
import { api, errorText, ApiError } from '../api';
import { Logo, productName, usePublicBranding } from '../branding';
import { setLocale, t, fmtDate, fmtDateTime } from '../i18n';
import { can, useApp } from '../app-context';
import {
  Badge,
  Button,
  Card,
  Empty,
  FormRow,
  Markdown,
  Modal,
  MultiSelect,
  PageHeader,
  Spinner,
  Toggle,
  ask,
  cx,
  useToast,
} from '../components/ui';

export type Campaign = {
  id: string;
  policy_id: string;
  policy_ref: string;
  policy_title: string;
  version: string;
  message: string;
  due_date: string | null;
  reminder_days: number;
  follow_groups: boolean;
  status: 'active' | 'closed';
  created_at: string;
  created_by_name: string | null;
  total: number;
  acknowledged: number;
  pending: number;
  rate: number;
  overdue: boolean;
};
type Recipient = {
  id: string;
  name: string;
  email: string;
  external: boolean;
  status: string;
  sent_at: string | null;
  reminded_at: string | null;
  reminders: number;
  opened_at: string | null;
  acknowledged_at: string | null;
  method: string | null;
  signedAs: string | null;
  ip: string | null;
  sealValid: boolean | null;
};
type View = {
  id: string;
  status: string;
  closed: boolean;
  name: string;
  message: string;
  dueDate: string | null;
  acknowledgedAt: string | null;
  signedAs: string | null;
  seal: string | null;
  orgName: string;
  locale: 'en' | 'de';
  policy: { title: string; version: string; summary: string; content: string };
};

export function Progress({
  c,
  className,
}: {
  c: { acknowledged: number; total: number; rate: number };
  className?: string;
}) {
  return (
    <div className={cx('flex items-center gap-3', className)}>
      <div
        className="h-2 flex-1 rounded-full bg-zinc-100 dark:bg-zinc-800"
        role="img"
        aria-label={`${c.acknowledged} / ${c.total}`}
      >
        <div className="h-full rounded-full bg-brand-500" style={{ width: `${c.rate}%` }} />
      </div>
      <span className="w-24 shrink-0 text-right text-xs text-zinc-500 tabular-nums">
        <span className="font-medium text-zinc-900 dark:text-zinc-100">{c.acknowledged}</span> / {c.total} · {c.rate}%
      </span>
    </div>
  );
}

const CampaignBadge = ({ c }: { c: Campaign }) =>
  c.status === 'closed' ? (
    <Badge>{t('Closed')}</Badge>
  ) : c.overdue ? (
    <Badge color="red">{t('Overdue')}</Badge>
  ) : c.pending === 0 ? (
    <Badge color="green">{t('Complete')}</Badge>
  ) : (
    <Badge color="blue">{t('Running')}</Badge>
  );

export function CampaignList({ items }: { items: Campaign[] }) {
  return (
    <ul className="divide-y">
      {items.map((c) => (
        <li key={c.id}>
          <Link to={`/acknowledgements/${c.id}`} className="block px-5 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className="font-mono text-xs text-zinc-500">{c.policy_ref}</span>
              <span className="min-w-0 flex-1 truncate font-medium">
                {c.policy_title} <span className="font-normal text-zinc-500">v{c.version}</span>
              </span>
              <span className="text-xs text-zinc-500">
                {c.due_date ? `${t('Due')} ${fmtDate(c.due_date)}` : fmtDate(c.created_at)}
              </span>
              <CampaignBadge c={c} />
            </div>
            <Progress c={c} className="mt-2" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function Acknowledgements() {
  const { data } = useQuery({ queryKey: ['campaigns'], queryFn: () => api<Campaign[]>('/api/acknowledgements') });
  if (!data) return <Spinner />;
  return (
    <>
      <PageHeader
        title={t('Acknowledgements')}
        subtitle={t('Who has confirmed which policy. A request is started from an approved policy.')}
      />
      <Card pad={false}>
        {data.length === 0 ? (
          <Empty
            title={t('No requests yet.')}
            hint={t('Open an approved policy and choose "Request acknowledgement".')}
          />
        ) : (
          <CampaignList items={data} />
        )}
      </Card>
    </>
  );
}

export type AudienceDraft = { groups: string[]; users: string[]; externals: string };
export const parseExternals = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const m = /^(.*?)[\s,;<]*([^\s,;<>]+@[^\s,;<>]+)>?$/.exec(l);
      return m ? { name: m[1].trim().replace(/[,;]$/, '') || m[2], email: m[2] } : { name: l, email: '' };
    });

export function AudienceFields({ a, set }: { a: AudienceDraft; set: (a: AudienceDraft) => void }) {
  const { directory } = useApp();
  const ext = parseExternals(a.externals);
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <FormRow
          label={`${t('Groups')} (${a.groups.length})`}
          hint={t('Includes groups that come from Entra ID through SCIM.')}
        >
          <MultiSelect options={directory.groups} value={a.groups} onChange={(v) => set({ ...a, groups: v })} />
        </FormRow>
        <FormRow label={`${t('Users')} (${a.users.length})`}>
          <MultiSelect
            options={directory.users.map((u) => ({ id: u.id, name: `${u.name} · ${u.email}` }))}
            value={a.users}
            onChange={(v) => set({ ...a, users: v })}
          />
        </FormRow>
      </div>
      <FormRow
        label={`${t('External people')} (${ext.filter((e) => e.email).length})`}
        hint={t(
          'One per line: name and email address, for example "Mara Keller, mara@supplier.example". They confirm through a personal link and need no account.',
        )}
      >
        <textarea
          className="input"
          rows={3}
          value={a.externals}
          onChange={(e) => set({ ...a, externals: e.target.value })}
        />
      </FormRow>
      {ext.some((e) => !e.email) && (
        <p className="text-xs text-red-600 dark:text-red-400">
          {t('A line has no email address')}:{' '}
          {ext
            .filter((e) => !e.email)
            .map((e) => e.name)
            .join(', ')}
        </p>
      )}
    </div>
  );
}

/** `initial`: the audience and message to start from, for example those of the last campaign after a major version. */
export type CampaignPrefill = {
  audience?: { groups?: string[]; users?: string[]; externals?: { name: string; email: string }[] };
  followGroups?: boolean;
  message?: string;
};
export function StartCampaignModal({
  policy,
  onClose,
  initial,
}: {
  policy: { id: string; ref: string; title: string; data: Record<string, any> };
  onClose: () => void;
  initial?: CampaignPrefill | null;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [a, setA] = useState<AudienceDraft>(() => ({
    groups: initial?.audience?.groups ?? [],
    users: initial?.audience?.users ?? [],
    externals: (initial?.audience?.externals ?? []).map((e) => `${e.name} <${e.email}>`).join('\n'),
  }));
  const [due, setDue] = useState(() => new Date(Date.now() + 21 * 86_400_000).toISOString().slice(0, 10));
  const [reminder, setReminder] = useState(7);
  const [follow, setFollow] = useState(initial?.followGroups ?? true);
  const [message, setMessage] = useState(initial?.message ?? '');
  const ext = parseExternals(a.externals);
  const start = useMutation({
    mutationFn: () =>
      api<Campaign>('/api/acknowledgements', {
        body: {
          policyId: policy.id,
          groups: a.groups,
          users: a.users,
          externals: ext,
          dueDate: due || null,
          reminderDays: reminder,
          followGroups: follow,
          message,
        },
      }),
    onSuccess: (c) => {
      void qc.invalidateQueries({ queryKey: ['policy-versions'] });
      void qc.invalidateQueries({ queryKey: ['campaigns'] });
      toast.ok(`${t('Request sent to')} ${c.total}`);
      onClose();
    },
    onError: toast.error,
  });
  const empty = !a.groups.length && !a.users.length && !ext.length;
  return (
    <Modal
      wide
      title={`${t('Request acknowledgement')}: ${policy.ref}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button
            variant="primary"
            loading={start.isPending}
            disabled={empty || ext.some((e) => !e.email)}
            onClick={() => start.mutate()}
          >
            {t('Send request')}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <p className="rounded-lg bg-zinc-50 p-3 text-sm dark:bg-zinc-950/40">
          {t('People confirm exactly this version')}:{' '}
          <span className="font-medium">
            {policy.title}
            {policy.data.version ? ` v${policy.data.version}` : ''}
          </span>
          . {t('A later change to the policy does not alter what they confirmed.')}
        </p>
        <AudienceFields a={a} set={setA} />
        <div className="grid gap-4 sm:grid-cols-2">
          <FormRow label={t('Due date')}>
            <input type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} />
          </FormRow>
          <FormRow label={t('Remind every')}>
            <select className="input" value={reminder} onChange={(e) => setReminder(Number(e.target.value))}>
              <option value={0}>{t('Never')}</option>
              {[3, 7, 14].map((d) => (
                <option key={d} value={d}>
                  {d} {t('days')}
                </option>
              ))}
            </select>
          </FormRow>
        </div>
        <FormRow label={t('Message in the email')}>
          <textarea
            className="input"
            rows={3}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={t('Optional. Why this policy matters or what changed.')}
          />
        </FormRow>
        {a.groups.length > 0 && (
          <Toggle checked={follow} onChange={setFollow} label={t('Also ask people who join these groups later')} />
        )}
      </div>
    </Modal>
  );
}

export function CampaignDetail() {
  const { id } = useParams();
  const { me } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [a, setA] = useState<AudienceDraft>({ groups: [], users: [], externals: '' });
  const [only, setOnly] = useState<'all' | 'pending' | 'acknowledged'>('all');
  const { data: c, error } = useQuery({
    queryKey: ['campaign', id],
    queryFn: () => api<Campaign & { groupNames: string[]; recipients: Recipient[] }>(`/api/acknowledgements/${id}`),
  });
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['campaign'] });
    void qc.invalidateQueries({ queryKey: ['campaigns'] });
  };
  const remind = useMutation({
    mutationFn: (recipientId?: string) =>
      api<{ sent: number }>(`/api/acknowledgements/${id}/remind`, { body: { recipientId } }),
    onSuccess: (r) => {
      done();
      toast.ok(`${r.sent} ${t('reminders sent')}`);
    },
    onError: toast.error,
  });
  const close = useMutation({
    mutationFn: () => api(`/api/acknowledgements/${id}/close`, { method: 'POST' }),
    onSuccess: done,
    onError: toast.error,
  });
  const drop = useMutation({
    mutationFn: (rid: string) => api(`/api/acknowledgements/${id}/recipients/${rid}`, { method: 'DELETE' }),
    onSuccess: done,
    onError: toast.error,
  });
  const extend = useMutation({
    mutationFn: () =>
      api(`/api/acknowledgements/${id}/recipients`, {
        body: { groups: a.groups, users: a.users, externals: parseExternals(a.externals) },
      }),
    onSuccess: () => {
      done();
      setAdding(false);
      setA({ groups: [], users: [], externals: '' });
    },
    onError: toast.error,
  });
  if (error)
    return (
      <Empty
        title={t('Page not found')}
        action={
          <Link to="/acknowledgements">
            <Button>{t('Back')}</Button>
          </Link>
        }
      />
    );
  if (!c) return <Spinner />;
  const manage = can(me, 'acknowledgements.manage') && c.status === 'active';
  const rows = c.recipients.filter((r) => only === 'all' || r.status === only);
  return (
    <>
      <Link
        to="/acknowledgements"
        className="no-print mb-3 inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
      >
        <ArrowLeft className="size-4" />
        {t('Acknowledgements')}
      </Link>
      <PageHeader
        title={
          <>
            {c.policy_title} <span className="font-normal text-zinc-500">v{c.version}</span>
          </>
        }
        subtitle={
          <>
            <Link className="text-brand-600 hover:underline dark:text-brand-400" to={`/m/policies/${c.policy_id}`}>
              {c.policy_ref}
            </Link>{' '}
            · {t('Started')} {fmtDate(c.created_at)}
            {c.created_by_name ? ` · ${c.created_by_name}` : ''}
            {c.due_date ? ` · ${t('Due')} ${fmtDate(c.due_date)}` : ''}
          </>
        }
        actions={
          <>
            {manage && c.pending > 0 && (
              <Button
                icon={<BellRing className="size-4" />}
                loading={remind.isPending && !remind.variables}
                onClick={() => remind.mutate(undefined)}
              >
                {t('Remind all')}
              </Button>
            )}
            {manage && (
              <Button icon={<UserPlus className="size-4" />} onClick={() => setAdding(true)}>
                {t('Add people')}
              </Button>
            )}
            <a href={`/api/acknowledgements/${c.id}/export.csv`}>
              <Button icon={<Download className="size-4" />}>CSV</Button>
            </a>
            {manage && (
              <Button
                variant="ghost"
                onClick={async () => {
                  if (await ask(t('Close this request? Open links stop working.'))) close.mutate();
                }}
              >
                {t('Close')}
              </Button>
            )}
          </>
        }
      />
      <Card className="mb-6">
        <div className="flex flex-wrap items-center gap-4">
          <div>
            <div className="text-3xl font-semibold tabular-nums">{c.rate}%</div>
            <div className="text-xs text-zinc-500">
              {c.acknowledged} / {c.total} {t('confirmed')}
            </div>
          </div>
          <Progress c={c} className="min-w-48 flex-1" />
          <CampaignBadge c={c} />
        </div>
        {(c.groupNames.length > 0 || c.message) && (
          <div className="mt-4 space-y-1 border-t pt-4 text-sm text-zinc-600 dark:text-zinc-400">
            {c.groupNames.length > 0 && (
              <p>
                {t('Groups')}: {c.groupNames.join(', ')}
                {c.follow_groups ? ` (${t('new members are added')})` : ''}
              </p>
            )}
            {c.message && <p className="whitespace-pre-wrap">{c.message}</p>}
          </div>
        )}
      </Card>
      <Card
        pad={false}
        title={t('Recipients')}
        actions={
          <div className="flex rounded-lg border p-0.5 text-xs">
            {(['all', 'pending', 'acknowledged'] as const).map((k) => (
              <button
                key={k}
                onClick={() => setOnly(k)}
                className={cx(
                  'rounded-md px-2.5 py-1',
                  only === k ? 'bg-zinc-100 font-medium dark:bg-zinc-800' : 'text-zinc-500',
                )}
              >
                {t(k === 'all' ? 'All' : k === 'pending' ? 'Open' : 'Confirmed')}
              </button>
            ))}
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b">
                <th className="th">{t('Name')}</th>
                <th className="th">{t('Status')}</th>
                <th className="th">{t('Sent')}</th>
                <th className="th">{t('Confirmed')}</th>
                <th className="th">{t('Proof')}</th>
                <th className="th" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="td">
                    <div className="font-medium">
                      {r.name}
                      {r.external && (
                        <span className="ml-2 align-middle">
                          <Badge color="purple">{t('External')}</Badge>
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-zinc-500">{r.email}</div>
                  </td>
                  <td className="td">
                    {r.status === 'acknowledged' ? (
                      <Badge color="green">{t('Confirmed')}</Badge>
                    ) : r.opened_at ? (
                      <Badge color="amber">{t('Opened')}</Badge>
                    ) : (
                      <Badge>{t('Open')}</Badge>
                    )}
                  </td>
                  <td className="td text-xs text-zinc-500 tabular-nums">
                    {fmtDate(r.sent_at)}
                    {r.reminders > 0 && (
                      <div>
                        {r.reminders} × {t('reminded')}
                      </div>
                    )}
                  </td>
                  <td className="td text-xs tabular-nums">
                    {r.acknowledged_at ? fmtDateTime(r.acknowledged_at) : '—'}
                  </td>
                  <td className="td text-xs text-zinc-500">
                    {r.status === 'acknowledged' && (
                      <>
                        <div>
                          {r.method === 'session'
                            ? t('Signed in')
                            : `${t('Personal link')}, ${t('signed as')} ${r.signedAs}`}
                          {r.ip ? ` · ${r.ip}` : ''}
                        </div>
                        <div
                          className={cx(
                            'flex items-center gap-1',
                            r.sealValid
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'font-medium text-red-600 dark:text-red-400',
                          )}
                        >
                          <ShieldCheck className="size-3.5" />
                          {t(r.sealValid ? 'Seal intact' : 'Seal broken: this entry was changed afterwards')}
                        </div>
                      </>
                    )}
                  </td>
                  <td className="td text-right whitespace-nowrap">
                    {manage && r.status === 'pending' && (
                      <>
                        <Button
                          size="sm"
                          variant="ghost"
                          loading={remind.isPending && remind.variables === r.id}
                          onClick={() => remind.mutate(r.id)}
                        >
                          {t('Remind')}
                        </Button>
                        <button
                          aria-label={t('Remove')}
                          className="rounded p-1 align-middle text-zinc-400 hover:text-red-600"
                          onClick={() => drop.mutate(r.id)}
                        >
                          <X className="size-3.5" />
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {adding && (
        <Modal
          wide
          title={t('Add people')}
          onClose={() => setAdding(false)}
          footer={
            <>
              <Button onClick={() => setAdding(false)}>{t('Cancel')}</Button>
              <Button
                variant="primary"
                icon={<Plus className="size-4" />}
                loading={extend.isPending}
                onClick={() => extend.mutate()}
              >
                {t('Send request')}
              </Button>
            </>
          }
        >
          <AudienceFields a={a} set={setA} />
        </Modal>
      )}
    </>
  );
}

/** The document with the confirmation below it. Used by the personal link and inside the app. */
function Reader({
  view,
  onConfirm,
  busy,
  askName,
  error,
}: {
  view: View;
  onConfirm: (name: string) => void;
  busy: boolean;
  askName: boolean;
  error?: string;
}) {
  const [name, setName] = useState(askName ? view.name : '');
  const [read, setRead] = useState(false);
  return (
    <div className="space-y-6">
      {view.message && (
        <p className="rounded-lg bg-brand-50 p-4 text-sm whitespace-pre-wrap text-brand-900 dark:bg-brand-500/10 dark:text-brand-200">
          {view.message}
        </p>
      )}
      <article className="card p-6 sm:p-8">
        <header className="mb-5 border-b pb-4">
          <h1 className="text-xl font-semibold tracking-tight">{view.policy.title}</h1>
          <p className="mt-1 text-sm text-zinc-500">
            {t('Version')} {view.policy.version || '—'}
            {view.dueDate && view.status !== 'acknowledged'
              ? ` · ${t('Please confirm by')} ${fmtDate(view.dueDate)}`
              : ''}
          </p>
        </header>
        {view.policy.summary && <p className="mb-5 text-sm font-medium">{view.policy.summary}</p>}
        {view.policy.content ? (
          <Markdown text={view.policy.content} />
        ) : (
          <p className="text-sm text-zinc-500">
            {t('The text of this policy is kept as a document. Ask the sender for it if you do not have it.')}
          </p>
        )}
      </article>
      {view.status === 'acknowledged' ? (
        <div className="card flex items-start gap-3 border-emerald-300 bg-emerald-50 p-5 dark:border-emerald-800 dark:bg-emerald-500/10">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600" />
          <div className="min-w-0 text-sm">
            <p className="font-semibold">
              {t('Confirmed')} {fmtDateTime(view.acknowledgedAt)}
              {view.signedAs ? ` · ${view.signedAs}` : ''}
            </p>
            <p className="mt-1 text-zinc-600 dark:text-zinc-400">{t('Thank you. You can close this page.')}</p>
            {view.seal && (
              <p className="mt-2 font-mono text-[11px] break-all text-zinc-500">
                {t('Seal')}: {view.seal}
              </p>
            )}
            <button
              className="no-print mt-2 inline-flex items-center gap-1 text-xs text-brand-600 underline dark:text-brand-400"
              onClick={() => window.print()}
            >
              <Printer className="size-3.5" />
              {t('Print')}
            </button>
          </div>
        </div>
      ) : view.closed ? (
        <div className="card p-5 text-sm text-zinc-500">
          {t('This request has been closed. A confirmation is no longer needed.')}
        </div>
      ) : (
        <form
          className="card space-y-4 p-5"
          onSubmit={(e) => {
            e.preventDefault();
            onConfirm(name);
          }}
        >
          <label className="flex cursor-pointer items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-brand-600"
              checked={read}
              onChange={(e) => setRead(e.target.checked)}
            />
            <span>{t('I have read and understood this document and will follow it.')}</span>
          </label>
          {askName && (
            <FormRow label={t('Your full name')} required>
              <input
                className="input max-w-sm"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="name"
              />
            </FormRow>
          )}
          {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <Button variant="primary" type="submit" loading={busy} disabled={!read || (askName && !name.trim())}>
            {t('Confirm')}
          </Button>
        </form>
      )}
    </div>
  );
}

/** Opened through the personal link from the email, without signing in. */
export function PublicAcknowledgement() {
  const { token } = useParams();
  const [view, setView] = useState<View | null>(null);
  const [failed, setFailed] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const branding = usePublicBranding();
  const load = () =>
    api<View>(`/api/public/acknowledgements/${token}`)
      .then((v) => {
        setLocale(v.locale);
        setView(v);
      })
      .catch((e) => setFailed(e instanceof ApiError && e.status === 404 ? 'This link is not valid.' : errorText(e)));
  useEffect(() => {
    void load();
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps
  const confirm = async (name: string) => {
    setBusy(true);
    setError('');
    try {
      await api(`/api/public/acknowledgements/${token}/confirm`, { body: { name, confirm: true } });
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto min-h-screen max-w-3xl px-4 py-8 sm:py-12">
      <div className="mb-6 flex items-center gap-2.5">
        <Logo branding={branding} />
        <span className="text-sm font-semibold">{view?.orgName ?? productName(branding)}</span>
        {view && <span className="ml-auto text-sm text-zinc-500">{view.name}</span>}
      </div>
      {failed ? (
        <div className="card p-8 text-center text-sm text-zinc-600">{t(failed)}</div>
      ) : !view ? (
        <Spinner />
      ) : (
        <Reader view={view} onConfirm={confirm} busy={busy} askName error={error} />
      )}
    </div>
  );
}

/** The same document for someone who is signed in. Their account is the proof, so no name is asked. */
export function MyAcknowledgement() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const { data, error } = useQuery({
    queryKey: ['my-ack', id],
    queryFn: () => api<View>(`/api/acknowledgements/mine/${id}`),
  });
  const confirm = useMutation({
    mutationFn: () => api(`/api/acknowledgements/mine/${id}/confirm`, { body: { confirm: true } }),
    onSuccess: () => {
      void qc.invalidateQueries();
      toast.ok(t('Confirmed'));
    },
    onError: toast.error,
  });
  if (error)
    return (
      <Empty
        title={t('Page not found')}
        action={
          <Link to="/work">
            <Button>{t('Back')}</Button>
          </Link>
        }
      />
    );
  if (!data) return <Spinner />;
  return (
    <div className="mx-auto max-w-3xl">
      <Link
        to="/work"
        className="no-print mb-3 inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
      >
        <ArrowLeft className="size-4" />
        {t('My work')}
      </Link>
      <Reader view={data} onConfirm={() => confirm.mutate()} busy={confirm.isPending} askName={false} />
    </div>
  );
}
