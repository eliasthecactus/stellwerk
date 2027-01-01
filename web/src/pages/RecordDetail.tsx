import { Suspense, lazy, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Download, FileSignature, Link2, Paperclip, Pencil, Plus, Printer, Trash2, X } from 'lucide-react';
import { ApiError, api, pickableStatuses, type Rec } from '../api';
import type { ActivityEntry, EditConflict, RecordAdditions, SearchHit, SentForm } from '../../../server/src/shared';
import { L, t, fmtDate, fmtDateTime } from '../i18n';
import { can, useApp, useModule } from '../app-context';
import { Badge, Button, Card, Empty, Modal, Spinner, ask, cx, useToast } from '../components/ui';
import { FieldValue, OwnerSelect, RecordForm, StatusBadge, type RecordDraft } from '../components/fields';
import { SendFormModal } from '../components/SendFormModal';
import { ReferencesCard } from '../components/References';
import { DocumentControlCard } from '../components/DocumentPanels';
import { TemplateCard } from '../components/TemplatePanels';
import { ThreatsCard } from '../components/ThreatPanels';
import { DpiaSignOffCard, ProcessingDpiaCard, ProtectionNeedsCard } from '../components/PrivacyPanels';
import { PlanExercisesCard, RecoveryReadinessCard } from '../components/ContinuityPanels';
import { AffectedHostsCard, AssetVulnerabilitiesCard, CveDetailsCard } from '../components/VulnerabilityPanels';
import { ExceptionApprovalCard, ExceptionsForCard, ObligationCoverageCard } from '../components/ContextPanels';
import { ControlAssuranceCard, GapsCard, PolicyAcknowledgementCard } from '../components/RecordExtras';
import { VersionModal, fieldLabel, showValue } from '../components/RecordVersions';
import { EvidenceUseCard } from '../components/EvidenceUseCard';
import {
  DeadlinesCard,
  ReviewDecisionsCard,
  RiskAcceptanceCard,
  RiskHistoryCard,
  VisibilityRow,
} from '../components/RecordPanels';

// Only a training and an asset show their campaigns, so the card comes with the campaign pages, which are loaded when
// needed. It draws nothing until its own data is there, so nothing is shown while it is fetched either.
const RecordCampaignsCard = lazy(() => import('./Campaigns').then((m) => ({ default: m.RecordCampaignsCard })));

type Detail = Rec & RecordAdditions;

function LinkModal({ rec, onClose }: { rec: Detail; onClose: () => void }) {
  const { meta } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [relation, setRelation] = useState('related');
  const { data } = useQuery({
    queryKey: ['search', q],
    queryFn: () => api<SearchHit[]>(`/api/search?q=${encodeURIComponent(q)}`),
    enabled: q.trim().length >= 2,
  });
  const link = useMutation({
    mutationFn: (b: string) => api('/api/links', { body: { a: rec.id, b, relation } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['record'] });
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal title={t('Add link')} onClose={onClose}>
      <div className="space-y-3">
        <div className="flex gap-2">
          <select
            className="input w-44"
            value={relation}
            onChange={(e) => setRelation(e.target.value)}
            aria-label={t('Relation')}
          >
            {meta.relations.map((r) => (
              <option key={r} value={r}>
                {t(r)}
              </option>
            ))}
          </select>
          <input
            className="input"
            autoFocus
            placeholder={t('Search for a record…')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <ul className="max-h-72 divide-y overflow-y-auto rounded-lg border empty:hidden">
          {(data || [])
            .filter((r) => r.id !== rec.id)
            .map((r) => (
              <li key={r.id}>
                <button
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800"
                  onClick={() => link.mutate(r.id)}
                >
                  <span className="w-20 shrink-0 font-mono text-xs text-zinc-500 dark:text-zinc-400">{r.ref}</span>
                  <span className="flex-1 truncate">{r.title}</span>
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">
                    {L(meta.modules.find((m) => m.key === r.module)?.label)}
                  </span>
                </button>
              </li>
            ))}
        </ul>
      </div>
    </Modal>
  );
}

/** The person looked at a conflict and chose to keep editing: not an error to report. */
const STAYED = new Error('stayed');

export function RecordDetail() {
  const { module, id } = useParams();
  const mod = useModule(module);
  const { me, meta, directory } = useApp();
  const qc = useQueryClient();
  const nav = useNavigate();
  // The list this record was opened from, with its filters, sorting and page.
  const list: string | undefined = useLocation().state?.list;
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  // The record as it was when the form opened: what is saved and what counts as a conflict is measured against it.
  const [editing, setEditingBase] = useState<Detail | null>(null);
  const setEditing = (on: boolean) => setEditingBase(on && rec ? rec : null);
  const [dirty, setDirty] = useState(false);
  const [linking, setLinking] = useState(false);
  const [version, setVersion] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [tab, setTab] = useState<'comments' | 'history'>('comments');
  const [comment, setComment] = useState('');
  const key = ['record', module, id];
  const { data: rec, error } = useQuery({
    queryKey: key,
    queryFn: () => api<Detail>(`/api/records/${module}/${id}`),
    enabled: !!mod,
  });
  const canForms = can(me, 'forms.read') || can(me, 'forms.manage');
  const activity = useQuery({
    queryKey: ['activity', id],
    queryFn: () => api<ActivityEntry[]>(`/api/records/${module}/${id}/activity`),
    enabled: tab === 'history' && !!rec,
  });
  // An entry can be compared with today when the record changed after it.
  const lastChange = Math.max(
    0,
    ...(activity.data ?? []).filter((a) => a.action === 'record.updated').map((a) => a.seq),
  );
  const requests = useQuery({
    queryKey: ['form-requests', id],
    queryFn: () => api<SentForm[]>(`/api/form-requests?recordId=${rec!.id}`),
    enabled: !!rec && canForms,
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['record'] });
    void qc.invalidateQueries({ queryKey: ['activity'] });
    void qc.invalidateQueries({ queryKey: ['records'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
    void qc.invalidateQueries({ queryKey: ['my-work'] });
  };
  /**
   * Saves the given fields. The server is told which version the change started from; when somebody else changed one of
   * the same fields since, it refuses, and the person decides whether their values should replace the other ones.
   */
  const save = async (body: Record<string, unknown>, base: number, force = false): Promise<void> => {
    try {
      await api(`/api/records/${module}/${rec!.id}`, {
        method: 'PATCH',
        body: force ? body : { ...body, base_version: base },
      });
    } catch (e) {
      const said = e instanceof ApiError && e.status === 409 ? e.refusal : null;
      const c = said?.conflict ? (said as EditConflict) : null;
      if (!c) throw e;
      const label = (k: string) => {
        const f = mod!.fields.find((x) => x.key === k);
        return f
          ? L(f.label)
          : t(
              k === 'status'
                ? 'Status'
                : k === 'title'
                  ? 'Title'
                  : k === 'owner_id'
                    ? 'Owner'
                    : k === 'restricted_to'
                      ? 'Visible to'
                      : k,
            );
      };
      const overwrite = await ask({
        title: t('Somebody else changed this record'),
        body: (
          <>
            <p>{t('These fields were changed while you were editing. Saving replaces their values with yours.')}</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {c.fields.map((f) => (
                <li key={f.key}>
                  <span className="font-medium">{label(f.key)}</span>: {f.by}, {fmtDateTime(f.at)}
                </li>
              ))}
            </ul>
            <p className="mt-2">
              {t('Cancel keeps your changes in the form, so you can compare them with the history first.')}
            </p>
          </>
        ),
        action: t('Replace with my values'),
      });
      if (!overwrite) throw STAYED;
      await save(body, base, true);
    }
  };
  const patch = useMutation({
    mutationFn: (b: Record<string, unknown>) => save(b, editing?.version ?? rec!.version),
    onSuccess: () => {
      refresh();
      setEditing(false);
    },
    onError: (e) => {
      if (e !== STAYED) toast.error(e);
    },
  });
  /** Only what the person changed in the form is sent, so somebody else's change to another field stays. */
  const changed = (d: RecordDraft, from: Detail) => {
    const body: Record<string, unknown> = {};
    if (d.title !== from.title) body.title = d.title;
    if (d.status !== from.status) body.status = d.status;
    if (d.owner_id !== from.owner_id) body.owner_id = d.owner_id;
    const data = Object.fromEntries(
      Object.entries(d.data).filter(([k, v]) => JSON.stringify(v ?? null) !== JSON.stringify(from.data[k] ?? null)),
    );
    if (Object.keys(data).length) body.data = data;
    return body;
  };
  const remove = useMutation({
    mutationFn: () => api(`/api/records/${module}/${rec!.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      refresh();
      void qc.invalidateQueries({ queryKey: ['recycle-bin'] });
      toast.ok(t('Moved to the recycle bin'));
      void nav(list ?? `/m/${module}`);
    },
    onError: toast.error,
  });
  const addComment = useMutation({
    mutationFn: () => api(`/api/records/${module}/${rec!.id}/comments`, { body: { body: comment } }),
    onSuccess: () => {
      setComment('');
      refresh();
    },
    onError: toast.error,
  });
  const unlink = useMutation({
    mutationFn: (linkId: string) => api(`/api/links/${linkId}`, { method: 'DELETE' }),
    onSuccess: refresh,
    onError: toast.error,
  });
  const upload = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return api(`/api/records/${module}/${rec!.id}/attachments`, { form });
    },
    onSuccess: refresh,
    onError: toast.error,
  });
  const delAtt = useMutation({
    mutationFn: (attId: string) => api(`/api/attachments/${attId}`, { method: 'DELETE' }),
    onSuccess: refresh,
    onError: toast.error,
  });

  if (!mod || error)
    return (
      <Empty
        title={t('Page not found')}
        action={
          <Link to={mod ? `/m/${mod.key}` : '/'}>
            <Button>{t('Back')}</Button>
          </Link>
        }
      />
    );
  if (!rec) return <Spinner />;
  const editable = rec.can.update;

  // Fields are shown in the sections defined by the module, the first group has no heading.
  const sections: { title: string | null; fields: typeof mod.fields }[] = [];
  for (const f of mod.fields) {
    if (f.section || !sections.length) sections.push({ title: f.section ? L(f.section) : null, fields: [] });
    sections[sections.length - 1].fields.push(f);
  }

  return (
    <>
      <Link
        to={list ?? `/m/${mod.key}`}
        className="no-print mb-3 inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 dark:text-zinc-400"
      >
        <ArrowLeft className="size-4" />
        {L(mod.labelPlural)}
      </Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="mb-1 flex items-center gap-2">
            <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">{rec.ref}</span>
            <StatusBadge mod={mod} status={rec.status} />
          </div>
          <h1 className="text-xl font-semibold tracking-tight">{rec.title}</h1>
        </div>
        <div className="no-print flex flex-wrap items-center gap-2">
          {editable && (
            <Button icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>
              {t('Edit')}
            </Button>
          )}
          {/* A controlled document is printed as one, see PrintDocument. The card of document control brings it. */}
          {mod.controlled && (
            <Button icon={<Printer className="size-4" />} onClick={() => window.print()}>
              {t('Print')}
            </Button>
          )}
          {rec.can.delete && (
            <Button
              variant="ghost"
              icon={<Trash2 className="size-4" />}
              onClick={async () => {
                if (
                  await ask({
                    title: `${t('Delete')} ${rec.ref}?`,
                    body: `${rec.title}\n\n${t('The record leaves all lists, reports and the records linked to it. It can be put back from the recycle bin, with everything that belongs to it.')}`,
                    action: t('Delete'),
                  })
                )
                  remove.mutate();
              }}
            >
              {t('Delete')}
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title={t('Details')}>
            <div className="space-y-6">
              {sections.map((s, i) => (
                <div key={i}>
                  {s.title && (
                    <h3 className="mb-3 border-b pb-1.5 text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
                      {s.title}
                    </h3>
                  )}
                  <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
                    {s.fields.map((f) => (
                      <div
                        key={f.key}
                        className={cx((f.type === 'textarea' || f.type === 'markdown') && 'sm:col-span-2')}
                      >
                        <dt className="label">{L(f.label)}</dt>
                        <dd className="text-sm">
                          <FieldValue field={f} value={rec.data[f.key]} />
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            </div>
          </Card>

          {mod.key === 'assets' && <ProtectionNeedsCard rec={rec} editable={editable} />}
          {mod.key === 'vulnerabilities' && <AffectedHostsCard rec={rec} editable={editable} />}
          {mod.key === 'bc_plans' && <PlanExercisesCard rec={rec} />}
          {mod.key === 'risks' && <ThreatsCard rec={rec} editable={editable} />}
          {mod.key === 'risks' && <RiskHistoryCard rec={rec} />}
          {mod.key === 'audits' && rec.data.type === 'management_review' && <ReviewDecisionsCard rec={rec} />}
          <Card
            pad={false}
            title={
              <div className="flex gap-4">
                {(['comments', 'history'] as const).map((k) => (
                  <button
                    key={k}
                    onClick={() => setTab(k)}
                    className={cx(
                      tab === k
                        ? 'text-zinc-900 dark:text-zinc-100'
                        : 'font-normal text-zinc-500 hover:text-zinc-700 dark:text-zinc-400 dark:hover:text-zinc-200',
                    )}
                  >
                    {t(k === 'comments' ? 'Comments' : 'History')}
                    {k === 'comments' && rec.comments.length ? ` (${rec.comments.length})` : ''}
                  </button>
                ))}
              </div>
            }
          >
            {tab === 'comments' ? (
              <div className="p-5">
                {rec.comments.length === 0 && (
                  <p className="mb-4 text-sm text-zinc-500 dark:text-zinc-400">{t('No comments yet.')}</p>
                )}
                <ul className="mb-4 space-y-4">
                  {rec.comments.map((c) => (
                    <li key={c.id} className="text-sm">
                      <div className="mb-0.5 flex items-baseline gap-2">
                        <span className="font-medium">{c.user_name}</span>
                        <span className="text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
                          {fmtDateTime(c.created_at)}
                        </span>
                      </div>
                      <p className="whitespace-pre-wrap text-zinc-700 dark:text-zinc-300">{c.body}</p>
                    </li>
                  ))}
                </ul>
                <form
                  className="no-print flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (comment.trim()) addComment.mutate();
                  }}
                >
                  <textarea
                    className="input"
                    rows={2}
                    placeholder={t('Write a comment…')}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                  />
                  <Button
                    variant="primary"
                    type="submit"
                    className="self-end"
                    loading={addComment.isPending}
                    disabled={!comment.trim()}
                  >
                    {t('Comment')}
                  </Button>
                </form>
              </div>
            ) : !activity.data ? (
              <Spinner />
            ) : (
              <ul className="divide-y">
                {activity.data.map((a) => (
                  <li key={a.seq} className="px-5 py-3 text-sm">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-medium">{a.actor}</span>
                      <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">{a.action}</span>
                      <span className="ml-auto text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
                        {fmtDateTime(a.ts)}
                      </span>
                    </div>
                    {a.details?.changes && (
                      <ul className="mt-1.5 space-y-0.5 text-xs text-zinc-600 dark:text-zinc-400">
                        {Object.entries(a.details.changes).map(([k, [from, to]]) => (
                          <li key={k}>
                            <span className="font-medium">{fieldLabel(mod, k)}</span>:{' '}
                            <span className="line-through opacity-70">{showValue(mod, directory, k, from)}</span> →{' '}
                            {showValue(mod, directory, k, to)}
                          </li>
                        ))}
                      </ul>
                    )}
                    {(a.action === 'record.updated' || a.action === 'record.created') && a.seq < lastChange && (
                      <button
                        className="mt-1.5 text-xs text-brand-700 hover:underline dark:text-brand-300"
                        onClick={() => setVersion(a.seq)}
                      >
                        {t('Compare with today')}
                      </button>
                    )}
                  </li>
                ))}
                {activity.data.length >= 200 && (
                  <li className="px-5 py-3 text-xs text-zinc-500 dark:text-zinc-400">
                    {t('The 200 latest entries are shown. The audit log has all of them.')}
                  </li>
                )}
              </ul>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <dl className="space-y-4 text-sm">
              <div>
                <dt className="label">{t('Status')}</dt>
                <dd>
                  {editable ? (
                    <select
                      className="input"
                      aria-label={t('Status')}
                      value={rec.status}
                      onChange={(e) => patch.mutate({ status: e.target.value })}
                    >
                      {pickableStatuses(mod, rec.status).map((s) => (
                        <option key={s.value} value={s.value}>
                          {L(s.label)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <StatusBadge mod={mod} status={rec.status} />
                  )}
                </dd>
              </div>
              <div>
                <dt className="label">{t('Owner')}</dt>
                <dd>
                  {editable ? (
                    <OwnerSelect
                      label={t('Owner')}
                      value={rec.owner_id}
                      onChange={(v) => patch.mutate({ owner_id: v })}
                    />
                  ) : (
                    rec.owner?.name || '—'
                  )}
                </dd>
              </div>
              <VisibilityRow rec={rec} editable={editable} onChange={(v) => patch.mutate({ restricted_to: v })} />
            </dl>
            {/* A list of its own: a term and its value may be grouped in one element inside a list, not in two. */}
            <dl className="mt-4 grid grid-cols-2 gap-3 text-xs text-zinc-500 dark:text-zinc-400">
              <div>
                <dt className="font-medium">{t('Created')}</dt>
                <dd>
                  {fmtDate(rec.created_at)}
                  {rec.created_by_name ? ` · ${rec.created_by_name}` : ''}
                </dd>
              </div>
              <div>
                <dt className="font-medium">{t('Updated')}</dt>
                <dd>{fmtDateTime(rec.updated_at)}</dd>
              </div>
            </dl>
          </Card>

          {mod.key === 'incidents' && <DeadlinesCard rec={rec} deadlines={rec.deadlines ?? []} editable={editable} />}
          {mod.controlled && <DocumentControlCard rec={rec} />}
          {mod.controlled && <TemplateCard rec={rec} />}
          {mod.key === 'risks' && <RiskAcceptanceCard rec={rec} />}
          {mod.key === 'exceptions' && <ExceptionApprovalCard rec={rec} />}
          {mod.key === 'dpias' && <DpiaSignOffCard rec={rec} />}
          {mod.key === 'bia' && <RecoveryReadinessCard rec={rec} />}
          {(mod.key === 'trainings' || mod.key === 'assets') && (
            <Suspense fallback={null}>
              <RecordCampaignsCard rec={rec} />
            </Suspense>
          )}
          {mod.key === 'processing_activities' && <ProcessingDpiaCard rec={rec} editable={editable} />}
          {mod.key === 'vulnerabilities' && <CveDetailsCard rec={rec} />}
          {mod.key === 'assets' && <AssetVulnerabilitiesCard rec={rec} />}
          {(mod.key === 'policies' || mod.key === 'controls' || mod.key === 'vulnerabilities') && (
            <ExceptionsForCard rec={rec} />
          )}
          {mod.key === 'obligations' && <ObligationCoverageCard rec={rec} />}
          <GapsCard rec={rec} />
          {mod.key === 'controls' && <ControlAssuranceCard rec={rec} />}
          {mod.key === 'evidence' && <EvidenceUseCard rec={rec} />}
          {mod.key === 'policies' && <PolicyAcknowledgementCard rec={rec} />}

          <Card
            title={t('Links')}
            pad={false}
            actions={
              editable && (
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Link2 className="size-3.5" />}
                  onClick={() => setLinking(true)}
                >
                  {t('Add link')}
                </Button>
              )
            }
          >
            {rec.links.length === 0 ? (
              <p className="p-5 text-sm text-zinc-500 dark:text-zinc-400">{t('No links yet.')}</p>
            ) : (
              <ul className="divide-y">
                {rec.links.map((l) => (
                  <li key={l.id} className="group flex items-center gap-2 px-5 py-2.5 text-sm">
                    <Link to={`/m/${l.record.module}/${l.record.id}`} className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                        <span>
                          {t(l.relation)}
                          {l.direction === 'in' ? ' ←' : ' →'}
                        </span>
                        <span className="font-mono">{l.record.ref}</span>
                        <span>· {L(meta.modules.find((m) => m.key === l.record.module)?.label)}</span>
                      </div>
                      <div className="truncate hover:text-brand-600 dark:hover:text-brand-400">{l.record.title}</div>
                    </Link>
                    <StatusBadge mod={meta.modules.find((m) => m.key === l.record.module)} status={l.record.status} />
                    {editable && (
                      <button
                        aria-label={t('Delete')}
                        className="rounded p-1 text-zinc-400 opacity-0 group-hover:opacity-100 hover:text-red-600 focus:opacity-100"
                        onClick={() => unlink.mutate(l.id)}
                      >
                        <X className="size-3.5" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <ReferencesCard
            module={mod.key}
            recordId={rec.id}
            references={rec.references ?? []}
            editable={editable}
            rec={rec}
          />

          {canForms && (
            <Card
              title={t('Forms')}
              pad={false}
              actions={
                can(me, 'forms.manage') && (
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<FileSignature className="size-3.5" />}
                    onClick={() => setSending(true)}
                  >
                    {t('Send form')}
                  </Button>
                )
              }
            >
              {!requests.data?.length ? (
                <p className="p-5 text-sm text-zinc-500 dark:text-zinc-400">—</p>
              ) : (
                <ul className="divide-y">
                  {requests.data.map((r) => (
                    <li key={r.id}>
                      <Link
                        to={`/forms/requests/${r.id}`}
                        className="flex items-center gap-2 px-5 py-2.5 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{r.form_name}</span>
                          <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
                            {r.recipient_name || r.recipient_email} · {fmtDate(r.submitted_at || r.created_at)}
                          </span>
                        </span>
                        <Badge color={r.status === 'submitted' ? 'green' : r.status === 'revoked' ? 'gray' : 'amber'}>
                          {t(r.status)}
                        </Badge>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}

          {/* The server takes a file only from somebody who may edit the register, or from the person who created the record. */}
          <Card
            title={t('Attachments')}
            pad={false}
            actions={
              (editable || rec.created_by === me.id) && (
                <>
                  <input
                    ref={fileRef}
                    type="file"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) upload.mutate(f);
                      e.target.value = '';
                    }}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={upload.isPending}
                    icon={<Plus className="size-3.5" />}
                    onClick={() => fileRef.current?.click()}
                  >
                    {t('Upload')}
                  </Button>
                </>
              )
            }
          >
            {rec.attachments.length === 0 ? (
              <p className="p-5 text-sm text-zinc-500 dark:text-zinc-400">{t('No attachments.')}</p>
            ) : (
              <ul className="divide-y">
                {rec.attachments.map((a) => (
                  <li key={a.id} className="group flex items-center gap-2 px-5 py-2.5 text-sm">
                    <Paperclip className="size-3.5 shrink-0 text-zinc-400" />
                    <a
                      href={`/api/attachments/${a.id}`}
                      className="min-w-0 flex-1 truncate hover:text-brand-600"
                      download
                    >
                      {a.filename}
                    </a>
                    <span className="text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
                      {a.size > 1048576
                        ? `${(a.size / 1048576).toFixed(1)} MB`
                        : `${Math.max(1, Math.round(a.size / 1024))} kB`}
                    </span>
                    <a
                      href={`/api/attachments/${a.id}`}
                      download
                      aria-label={t('Download')}
                      className="rounded p-1 text-zinc-400 hover:text-brand-600"
                    >
                      <Download className="size-3.5" />
                    </a>
                    {editable && (
                      <button
                        aria-label={t('Delete')}
                        className="rounded p-1 text-zinc-400 hover:text-red-600"
                        onClick={() => delAtt.mutate(a.id)}
                      >
                        <X className="size-3.5" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {editing && (
        <Modal
          wide
          title={`${t('Edit')}: ${rec.ref}`}
          onClose={() => setEditing(false)}
          confirmClose={dirty && t('Discard your changes?')}
        >
          <RecordForm
            mod={mod}
            initial={editing}
            full
            onDirty={setDirty}
            busy={patch.isPending}
            onCancel={() => setEditing(false)}
            onSubmit={(d) => patch.mutate(changed(d, editing))}
          />
        </Modal>
      )}
      {version !== null && (
        <VersionModal mod={mod} recordId={rec.id} seq={version} editable={editable} onClose={() => setVersion(null)} />
      )}
      {linking && <LinkModal rec={rec} onClose={() => setLinking(false)} />}
      {sending && (
        <SendFormModal
          record={rec}
          onClose={() => {
            setSending(false);
            void qc.invalidateQueries({ queryKey: ['form-requests'] });
          }}
        />
      )}
    </>
  );
}
