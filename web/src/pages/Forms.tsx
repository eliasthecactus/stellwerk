import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Copy,
  Plus,
  Printer,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { api, type Rec } from '../api';
import { t, fmtDate, fmtDateTime } from '../i18n';
import { can, useApp } from '../app-context';
import {
  Badge,
  Button,
  Card,
  Empty,
  FormRow,
  Modal,
  PageHeader,
  Spinner,
  Toggle,
  ask,
  useToast,
} from '../components/ui';

export type FormField = {
  key?: string;
  label: string;
  type: string;
  help?: string;
  required?: boolean;
  options?: string[];
};
const TYPE_LABELS: Record<string, string> = {
  text: 'Short text',
  textarea: 'Long text',
  select: 'Dropdown',
  radio: 'Single choice',
  checkbox: 'Multiple choice',
  yesno: 'Yes / No',
  date: 'Date',
  number: 'Number',
  email: 'Email',
  section: 'Section heading',
  info: 'Information text',
};
const statusColor = (s: string) =>
  s === 'submitted' ? 'green' : s === 'revoked' ? 'gray' : s === 'opened' ? 'blue' : 'amber';

export function SendFormModal({ record, formId, onClose }: { record?: Rec; formId?: string; onClose: () => void }) {
  const toast = useToast();
  const forms = useQuery({ queryKey: ['forms'], queryFn: () => api<any[]>('/api/forms') });
  const suppliers = useQuery({
    queryKey: ['records', 'suppliers', 'pick'],
    queryFn: () => api<{ items: Rec[] }>('/api/records/suppliers?limit=500&sort=title&order=asc'),
    enabled: !record,
  });
  const [d, setD] = useState({
    formId: formId || '',
    recordId: record?.id || '',
    recipientName: record?.data.contact_name || '',
    recipientEmail: record?.data.contact_email || '',
    dueDate: '',
    message: '',
    notify: true,
  });
  const [url, setUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const send = useMutation({
    mutationFn: () =>
      api<{ url: string }>('/api/form-requests', {
        body: { ...d, recordId: d.recordId || null, dueDate: d.dueDate || null },
      }),
    onSuccess: (r) => setUrl(r.url),
    onError: toast.error,
  });
  const active = (forms.data || []).filter((f) => f.active);
  useEffect(() => {
    if (!d.formId && active.length) setD((x) => ({ ...x, formId: active[0].id }));
  }, [active.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickSupplier = (id: string) => {
    const s = suppliers.data?.items.find((x) => x.id === id);
    setD({
      ...d,
      recordId: id,
      recipientName: s?.data.contact_name || d.recipientName,
      recipientEmail: s?.data.contact_email || d.recipientEmail,
    });
  };
  if (url) {
    return (
      <Modal
        title={t('Personal link')}
        onClose={onClose}
        footer={
          <Button variant="primary" onClick={onClose}>
            {t('Close')}
          </Button>
        }
      >
        <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
          {d.notify && d.recipientEmail ? `${t('Sent')}: ${d.recipientEmail}` : ''}
        </p>
        <div className="flex gap-2">
          <input className="input font-mono text-xs" readOnly value={url} onFocus={(e) => e.target.select()} />
          <Button
            icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />}
            onClick={() => {
              void navigator.clipboard.writeText(url);
              setCopied(true);
            }}
          >
            {t(copied ? 'Copied' : 'Copy')}
          </Button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal
      title={t('Send form')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button
            variant="primary"
            icon={<Send className="size-4" />}
            loading={send.isPending}
            disabled={!d.formId}
            onClick={() => send.mutate()}
          >
            {t('Send')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormRow label={t('Form')}>
          <select className="input" value={d.formId} onChange={(e) => setD({ ...d, formId: e.target.value })}>
            {active.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </FormRow>
        {!record && (
          <FormRow label={t('Supplier')}>
            <select className="input" value={d.recordId} onChange={(e) => pickSupplier(e.target.value)}>
              <option value="">{t('None')}</option>
              {(suppliers.data?.items || []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.ref} {s.title}
                </option>
              ))}
            </select>
          </FormRow>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormRow label={t('Recipient name')}>
            <input
              className="input"
              value={d.recipientName}
              onChange={(e) => setD({ ...d, recipientName: e.target.value })}
            />
          </FormRow>
          <FormRow label={t('Recipient email')}>
            <input
              className="input"
              type="email"
              value={d.recipientEmail}
              onChange={(e) => setD({ ...d, recipientEmail: e.target.value })}
            />
          </FormRow>
        </div>
        <FormRow label={t('Due date')}>
          <input
            className="input sm:w-1/2"
            type="date"
            value={d.dueDate}
            onChange={(e) => setD({ ...d, dueDate: e.target.value })}
          />
        </FormRow>
        <FormRow label={t('Message')}>
          <textarea
            className="input"
            rows={3}
            value={d.message}
            onChange={(e) => setD({ ...d, message: e.target.value })}
          />
        </FormRow>
        <Toggle
          checked={d.notify}
          onChange={(v) => setD({ ...d, notify: v })}
          label={t('Send a copy of the link by mail')}
        />
      </div>
    </Modal>
  );
}

function RequestTable({ rows }: { rows: any[] }) {
  if (!rows.length) return <Empty title={t('No entries yet')} />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead className="border-b bg-zinc-50/60 dark:bg-zinc-800/30">
          <tr>
            <th className="th">{t('Form')}</th>
            <th className="th">{t('Recipient')}</th>
            <th className="th">{t('Record')}</th>
            <th className="th">{t('Status')}</th>
            <th className="th">{t('Sent')}</th>
            <th className="th">{t('Due')}</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r) => (
            <tr key={r.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/40">
              <td className="td">
                <Link className="font-medium hover:text-brand-600" to={`/forms/requests/${r.id}`}>
                  {r.form_name}
                </Link>
              </td>
              <td className="td">
                {r.recipient_name}
                <span className="block text-xs text-zinc-500">{r.recipient_email}</span>
              </td>
              <td className="td">
                {r.record_id ? (
                  <Link className="hover:text-brand-600" to={`/m/${r.record_module}/${r.record_id}`}>
                    <span className="font-mono text-xs text-zinc-500">{r.record_ref}</span> {r.record_title}
                  </Link>
                ) : (
                  '—'
                )}
              </td>
              <td className="td">
                <Badge color={statusColor(r.status)}>{t(r.status)}</Badge>
              </td>
              <td className="td text-zinc-500 tabular-nums">{fmtDate(r.created_at)}</td>
              <td className="td text-zinc-500 tabular-nums">{fmtDate(r.due_date) || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Forms() {
  const { me } = useApp();
  const [sending, setSending] = useState(false);
  const qc = useQueryClient();
  const forms = useQuery({ queryKey: ['forms'], queryFn: () => api<any[]>('/api/forms') });
  const requests = useQuery({ queryKey: ['form-requests', 'all'], queryFn: () => api<any[]>('/api/form-requests') });
  const manage = can(me, 'forms.manage');
  if (!forms.data) return <Spinner />;
  return (
    <>
      <PageHeader
        title={t('Forms')}
        subtitle={t(
          'Questionnaires and declarations that suppliers and other people fill in and sign through a personal link.',
        )}
        actions={
          manage && (
            <>
              <Button icon={<Send className="size-4" />} onClick={() => setSending(true)}>
                {t('Send form')}
              </Button>
              <Link to="/forms/new">
                <Button variant="primary" icon={<Plus className="size-4" />}>
                  {t('New form')}
                </Button>
              </Link>
            </>
          )
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {forms.data.map((f) => (
          <Link
            key={f.id}
            to={`/forms/${f.id}`}
            className="card p-5 transition hover:border-brand-300 dark:hover:border-brand-700"
          >
            <div className="flex items-start justify-between gap-2">
              <h3 className="font-semibold">{f.name}</h3>
              {!f.active && <Badge>{t('Archived')}</Badge>}
            </div>
            <p className="mt-1 line-clamp-2 min-h-10 text-sm text-zinc-500">{f.description}</p>
            <div className="mt-3 flex flex-wrap gap-2 text-xs text-zinc-500">
              <span>
                {f.fields.filter((x: any) => !['section', 'info'].includes(x.type)).length}{' '}
                {t('Questions').toLowerCase()}
              </span>
              ·
              <span>
                {f.submitted} / {f.requests} {t('submitted')}
              </span>
              {f.require_signature && (
                <>
                  <span>·</span>
                  <span>{t('Signature')}</span>
                </>
              )}
            </div>
          </Link>
        ))}
        {forms.data.length === 0 && (
          <Card className="sm:col-span-2 xl:col-span-3">
            <Empty title={t('No entries yet')} />
          </Card>
        )}
      </div>
      <Card title={t('Requests')} pad={false}>
        {requests.data ? <RequestTable rows={requests.data} /> : <Spinner />}
        {(requests.data?.length ?? 0) >= 300 && (
          <p className="border-t px-5 py-2 text-xs text-zinc-500">{t('The 300 latest requests are shown.')}</p>
        )}
      </Card>
      {sending && (
        <SendFormModal
          onClose={() => {
            setSending(false);
            void qc.invalidateQueries({ queryKey: ['form-requests'] });
            void qc.invalidateQueries({ queryKey: ['forms'] });
          }}
        />
      )}
    </>
  );
}

export function FormEditor() {
  const { id } = useParams();
  const isNew = id === 'new';
  const { me } = useApp();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const manage = can(me, 'forms.manage');
  const existing = useQuery({ queryKey: ['form', id], queryFn: () => api<any>(`/api/forms/${id}`), enabled: !isNew });
  const requests = useQuery({
    queryKey: ['form-requests', 'form', id],
    queryFn: () => api<any[]>(`/api/form-requests?formId=${id}`),
    enabled: !isNew,
  });
  const [f, setF] = useState<any>(
    isNew
      ? {
          name: '',
          description: '',
          intro: '',
          require_signature: true,
          active: true,
          fields: [{ label: '', type: 'text', required: true }],
        }
      : null,
  );
  const [sending, setSending] = useState(false);
  useEffect(() => {
    if (existing.data) setF(existing.data);
  }, [existing.data]);
  const save = useMutation({
    mutationFn: () => api<any>(isNew ? '/api/forms' : `/api/forms/${id}`, { method: isNew ? 'POST' : 'PUT', body: f }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['forms'] });
      void qc.invalidateQueries({ queryKey: ['form'] });
      toast.ok(t('Saved'));
      if (isNew) void nav(`/forms/${r.id}`, { replace: true });
    },
    onError: toast.error,
  });
  const [deleting, setDeleting] = useState(false);
  const remove = useMutation({
    mutationFn: (withRequests: boolean) =>
      api<{ archived: boolean }>(`/api/forms/${id}${withRequests ? '?withRequests=true' : ''}`, { method: 'DELETE' }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['forms'] });
      void qc.invalidateQueries({ queryKey: ['form-requests'] });
      toast.ok(t(r.archived ? 'Archived' : 'Deleted'));
      void nav('/forms');
    },
    onError: toast.error,
  });
  if (!f) return <Spinner />;
  const fields: FormField[] = f.fields;
  const setField = (i: number, patch: Partial<FormField>) =>
    setF({ ...f, fields: fields.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const move = (i: number, d: number) => {
    const next = [...fields];
    const [x] = next.splice(i, 1);
    next.splice(i + d, 0, x);
    setF({ ...f, fields: next });
  };
  return (
    <>
      <Link
        to="/forms"
        className="mb-3 inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
      >
        <ArrowLeft className="size-4" />
        {t('Forms')}
      </Link>
      <PageHeader
        title={isNew ? t('New form') : f.name}
        actions={
          manage && (
            <>
              {!isNew && (
                <Button
                  variant="ghost"
                  icon={<Trash2 className="size-4" />}
                  onClick={async () => {
                    if (requests.data?.length) setDeleting(true);
                    else if (await ask({ title: `${t('Delete')}: ${f.name}?`, action: t('Delete') }))
                      remove.mutate(false);
                  }}
                >
                  {t('Delete')}
                </Button>
              )}
              {!isNew && (
                <Button icon={<Send className="size-4" />} onClick={() => setSending(true)}>
                  {t('Send form')}
                </Button>
              )}
              <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
                {t('Save')}
              </Button>
            </>
          )
        }
      />
      {deleting &&
        (() => {
          const sent = requests.data?.length ?? 0,
            signed = requests.data?.filter((r) => r.status === 'submitted').length ?? 0;
          return (
            <Modal
              title={t('Delete form')}
              onClose={() => setDeleting(false)}
              footer={
                <>
                  <Button variant="ghost" onClick={() => setDeleting(false)}>
                    {t('Cancel')}
                  </Button>
                  <Button loading={remove.isPending && remove.variables === false} onClick={() => remove.mutate(false)}>
                    {t('Archive')}
                  </Button>
                  <Button
                    variant="danger"
                    loading={remove.isPending && remove.variables === true}
                    onClick={async () => {
                      if (await ask(t('Delete the form and all its sent copies for good?'))) remove.mutate(true);
                    }}
                  >
                    {t('Delete everything')}
                  </Button>
                </>
              }
            >
              <div className="space-y-3 text-sm">
                <p>
                  {t('This form was sent {n} times; {m} copies were filled in and signed.')
                    .replace('{n}', String(sent))
                    .replace('{m}', String(signed))}
                </p>
                <p>
                  <strong>{t('Archive')}</strong>:{' '}
                  {t(
                    'the form can no longer be sent, the sent copies and their answers stay as evidence. Open links keep working until they are withdrawn.',
                  )}
                </p>
                <p>
                  <strong>{t('Delete everything')}</strong>:{' '}
                  {t(
                    'the form, every sent copy and all answers and signatures are deleted. Open links stop working. The audit log keeps that it happened.',
                  )}
                </p>
              </div>
            </Modal>
          );
        })()}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title={t('Questions')}>
            <div className="space-y-3">
              {fields.map((q, i) => (
                <div key={i} className="rounded-lg border p-3">
                  <div className="flex flex-wrap items-start gap-2">
                    <span className="mt-2 w-5 text-xs text-zinc-400 tabular-nums">{i + 1}</span>
                    <input
                      className="input min-w-48 flex-1"
                      placeholder={t('Label')}
                      aria-label={t('Label')}
                      value={q.label}
                      onChange={(e) => setField(i, { label: e.target.value })}
                    />
                    <select
                      className="input w-40"
                      aria-label={t('Type')}
                      value={q.type}
                      onChange={(e) => setField(i, { type: e.target.value })}
                    >
                      {Object.entries(TYPE_LABELS).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                    <div className="flex">
                      <button
                        aria-label={t('Move up')}
                        disabled={i === 0}
                        onClick={() => move(i, -1)}
                        className="rounded p-2 text-zinc-400 hover:text-zinc-700 disabled:opacity-30"
                      >
                        <ArrowUp className="size-4" />
                      </button>
                      <button
                        aria-label={t('Move down')}
                        disabled={i === fields.length - 1}
                        onClick={() => move(i, 1)}
                        className="rounded p-2 text-zinc-400 hover:text-zinc-700 disabled:opacity-30"
                      >
                        <ArrowDown className="size-4" />
                      </button>
                      <button
                        aria-label={t('Delete')}
                        onClick={() => setF({ ...f, fields: fields.filter((_, j) => j !== i) })}
                        className="rounded p-2 text-zinc-400 hover:text-red-600"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  </div>
                  {!['section', 'info'].includes(q.type) && (
                    <div className="mt-2 grid gap-2 pl-7 sm:grid-cols-2">
                      {['select', 'radio', 'checkbox'].includes(q.type) && (
                        <textarea
                          className="input"
                          rows={3}
                          placeholder={t('Options (one per line)')}
                          aria-label={t('Options (one per line)')}
                          value={(q.options || []).join('\n')}
                          onChange={(e) => setField(i, { options: e.target.value.split('\n') })}
                        />
                      )}
                      <div className="space-y-2">
                        <input
                          className="input"
                          placeholder={t('Help text')}
                          aria-label={t('Help text')}
                          value={q.help || ''}
                          onChange={(e) => setField(i, { help: e.target.value })}
                        />
                        <Toggle
                          checked={!!q.required}
                          onChange={(v) => setField(i, { required: v })}
                          label={t('Required')}
                        />
                      </div>
                    </div>
                  )}
                </div>
              ))}
              <Button
                icon={<Plus className="size-4" />}
                onClick={() => setF({ ...f, fields: [...fields, { label: '', type: 'text' }] })}
              >
                {t('Add question')}
              </Button>
            </div>
          </Card>
          {!isNew && (
            <Card title={t('Requests')} pad={false}>
              {requests.data ? <RequestTable rows={requests.data} /> : <Spinner />}
              {(requests.data?.length ?? 0) >= 300 && (
                <p className="border-t px-5 py-2 text-xs text-zinc-500">{t('The 300 latest requests are shown.')}</p>
              )}
            </Card>
          )}
        </div>
        <Card title={t('Settings')} className="self-start">
          <div className="space-y-4">
            <FormRow label={t('Name')} required>
              <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
            </FormRow>
            <FormRow label={t('Description')}>
              <textarea
                className="input"
                rows={2}
                value={f.description}
                onChange={(e) => setF({ ...f, description: e.target.value })}
              />
            </FormRow>
            <FormRow label={t('Introduction')} hint={t('Shown to the recipient above the questions.')}>
              <textarea
                className="input"
                rows={4}
                value={f.intro}
                onChange={(e) => setF({ ...f, intro: e.target.value })}
              />
            </FormRow>
            <Toggle
              checked={f.require_signature}
              onChange={(v) => setF({ ...f, require_signature: v })}
              label={t('Requires signature')}
            />
            {!isNew && (
              <div>
                <Toggle checked={f.active} onChange={(v) => setF({ ...f, active: v })} label={t('Active')} />
              </div>
            )}
          </div>
        </Card>
      </div>
      {sending && (
        <SendFormModal
          formId={id}
          onClose={() => {
            setSending(false);
            void qc.invalidateQueries({ queryKey: ['form-requests'] });
          }}
        />
      )}
    </>
  );
}

export function AnswerList({ fields, answers }: { fields: FormField[]; answers: Record<string, any> }) {
  return (
    <dl className="space-y-4">
      {fields.map((q, i) => {
        if (q.type === 'section')
          return (
            <h3 key={i} className="border-b pt-2 pb-1.5 text-xs font-semibold tracking-wide text-zinc-500 uppercase">
              {q.label}
            </h3>
          );
        if (q.type === 'info')
          return (
            <p key={i} className="text-sm text-zinc-500">
              {q.label}
            </p>
          );
        const v = answers[q.key!];
        return (
          <div key={i}>
            <dt className="text-sm font-medium">{q.label}</dt>
            <dd className="mt-0.5 text-sm whitespace-pre-wrap text-zinc-700 dark:text-zinc-300">
              {v === undefined || v === null ? (
                <span className="text-zinc-400">—</span>
              ) : typeof v === 'boolean' ? (
                t(v ? 'Yes' : 'No')
              ) : Array.isArray(v) ? (
                v.join(', ')
              ) : q.type === 'date' ? (
                fmtDate(v)
              ) : (
                String(v)
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export function RequestDetail() {
  const { id } = useParams();
  const { me } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const { data: r } = useQuery({ queryKey: ['form-request', id], queryFn: () => api<any>(`/api/form-requests/${id}`) });
  const revoke = useMutation({
    mutationFn: () => api(`/api/form-requests/${id}/revoke`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['form-request'] }),
    onError: toast.error,
  });
  const nav = useNavigate();
  const remove = useMutation({
    mutationFn: () => api(`/api/form-requests/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['form-requests'] });
      toast.ok(t('Deleted'));
      void nav('/forms');
    },
    onError: toast.error,
  });
  if (!r) return <Spinner />;
  return (
    <>
      <Link
        to="/forms"
        className="no-print mb-3 inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
      >
        <ArrowLeft className="size-4" />
        {t('Forms')}
      </Link>
      <PageHeader
        title={r.formName}
        subtitle={
          <>
            {r.recipientName} {r.recipientEmail && `· ${r.recipientEmail}`}{' '}
            {r.record && (
              <>
                ·{' '}
                <Link
                  className="text-brand-600 hover:underline dark:text-brand-400"
                  to={`/m/${r.record.module}/${r.record.id}`}
                >
                  {r.record.ref} {r.record.title}
                </Link>
              </>
            )}
          </>
        }
        actions={
          <>
            <Badge color={statusColor(r.status)}>{t(r.status)}</Badge>
            {r.status !== 'submitted' && r.status !== 'revoked' && can(me, 'forms.manage') && (
              <Button onClick={() => revoke.mutate()}>{t('Withdraw')}</Button>
            )}
            {r.status === 'submitted' && (
              <Button className="no-print" icon={<Printer className="size-4" />} onClick={() => window.print()}>
                {t('Print')}
              </Button>
            )}
            {can(me, 'forms.manage') && (
              <Button
                variant="ghost"
                className="no-print"
                icon={<Trash2 className="size-4" />}
                loading={remove.isPending}
                onClick={async () => {
                  if (
                    await ask(
                      t(
                        r.status === 'submitted'
                          ? 'Delete this filled-in and signed copy for good? It is evidence; the audit log keeps only its seal.'
                          : 'Delete this sent copy? The link stops working.',
                      ),
                    )
                  )
                    remove.mutate();
                }}
              >
                {t('Delete')}
              </Button>
            )}
          </>
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title={t('Answers')} className="lg:col-span-2">
          <AnswerList fields={r.form.fields} answers={r.answers} />
        </Card>
        <div className="space-y-6">
          <Card>
            <dl className="space-y-3 text-sm">
              <div>
                <dt className="label">{t('Sent')}</dt>
                <dd className="tabular-nums">{fmtDateTime(r.createdAt)}</dd>
              </div>
              {r.dueDate && (
                <div>
                  <dt className="label">{t('Due date')}</dt>
                  <dd className="tabular-nums">{fmtDate(r.dueDate)}</dd>
                </div>
              )}
              {r.submittedAt && (
                <div>
                  <dt className="label">{t('Submitted')}</dt>
                  <dd className="tabular-nums">{fmtDateTime(r.submittedAt)}</dd>
                </div>
              )}
            </dl>
          </Card>
          {r.status === 'submitted' && (
            <Card title={t('Signature')}>
              {r.signature ? (
                <>
                  <img
                    src={r.signature.image}
                    alt={t('Signature')}
                    className="mb-3 h-24 w-full rounded-lg border bg-white object-contain"
                  />
                  <dl className="space-y-2 text-sm">
                    <div>
                      <dt className="label">{t('Signed by')}</dt>
                      <dd>{r.signature.name}</dd>
                    </div>
                    <div>
                      <dt className="label">{t('Time')}</dt>
                      <dd className="tabular-nums">{fmtDateTime(r.signature.signedAt)}</dd>
                    </div>
                    <div>
                      <dt className="label">IP</dt>
                      <dd className="font-mono text-xs">{r.signature.ip}</dd>
                    </div>
                  </dl>
                </>
              ) : (
                <p className="text-sm text-zinc-500">—</p>
              )}
              <div
                className={`mt-4 flex items-start gap-2 rounded-lg p-3 text-sm ${r.sealValid ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-red-50 text-red-800 dark:bg-red-500/10 dark:text-red-300'}`}
              >
                {r.sealValid ? (
                  <ShieldCheck className="mt-0.5 size-4 shrink-0" />
                ) : (
                  <ShieldAlert className="mt-0.5 size-4 shrink-0" />
                )}
                <div className="min-w-0">
                  <div>
                    {t(r.sealValid ? 'The answers match the seal.' : 'The stored answers no longer match the seal!')}
                  </div>
                  <div className="mt-1 font-mono text-[11px] break-all opacity-80">
                    {t('Seal')}: {r.seal}
                  </div>
                </div>
              </div>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
