import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  BellRing,
  CheckCircle2,
  Download,
  ExternalLink,
  Fish,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { api, errorText, recOf, ApiError, type Me, type Rec } from '../api';
import { Logo, productName, usePublicBranding } from '../branding';
import { L, setLocale, t, fmtDate, fmtDateTime } from '../i18n';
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
  cx,
  useToast,
} from '../components/ui';
import { AudienceFields, parseExternals, type AudienceDraft } from '../components/AcknowledgementCampaigns';

// ----- shapes of the answers -----

type Kind = 'training' | 'access_review';
/** Training campaigns and access reviews are two pages of their own. A campaign is found under the page of its kind. */
const listPath = (kind: Kind) => (kind === 'access_review' ? '/access-reviews' : '/training-campaigns');
const listTitle = (kind: Kind) => (kind === 'access_review' ? 'Access reviews' : 'Training campaigns');
const campaignPath = (c: { id: string; kind: Kind }) => `${listPath(c.kind)}/${c.id}`;
/** Each kind has its own permissions. Managing includes reading. */
const permOf = (kind: Kind) => (kind === 'access_review' ? 'access_reviews' : 'campaigns');
const mayManage = (me: Me, kind: Kind) => can(me, `${permOf(kind)}.manage`);
const mayRead = (me: Me, kind: Kind) => can(me, `${permOf(kind)}.read`) || mayManage(me, kind);
type Counts = Record<string, number | null>;
export type CampaignBrief = {
  id: string;
  kind: Kind;
  title: string;
  message: string;
  due_date: string | null;
  reminder_days: number;
  follow_groups: boolean;
  status: 'draft' | 'active' | 'closed';
  created_at: string;
  sent_at: string | null;
  closed_at: string | null;
  options: Record<string, unknown>;
  /** What closing a campaign left behind: the evidence it wrote, and the campaign that follows it. */
  results: Record<string, unknown> & { evidence?: unknown[]; nextCampaign?: string };
  created_by_name: string | null;
  record: { id: string; ref: string; title: string; module: string } | null;
  counts: Counts;
  overdue: boolean;
};
type TrainingItem = {
  id: string;
  name: string;
  email: string | null;
  user_id: string | null;
  status: string;
  due: string | null;
  overdue: boolean;
  completed_on: string | null;
  score: number | null;
  passed: boolean | null;
  source: string | null;
  recorded_by: string | null;
  sealed: boolean;
  opened: boolean | null;
  clicked: boolean | null;
  submitted: boolean | null;
  reported: boolean | null;
  sent_at: string | null;
  reminders: number;
};
type ReviewItem = {
  id: string;
  account: string;
  display_name: string;
  entitlement: string | null;
  privileged: boolean;
  last_sign_in: string | null;
  enabled: boolean | null;
  asset: { id: string; ref: string; title: string };
  previous: { decision: string; note?: string } | null;
  user_id: string | null;
  status: 'pending' | 'decided';
  decision: string | null;
  note: string | null;
  decided_by: string | null;
  decided_at: string | null;
  method: string | null;
  escalated: { by: string; note: string; at: string }[];
  sealed: boolean;
  reviewer: { name: string; email: string } | null;
  task: { id: string; ref: string; status: string } | null;
};
type Reviewer = {
  id: string;
  name: string;
  email: string;
  user_id: string | null;
  external: boolean;
  sent_at: string | null;
  reminders: number;
  opened_at: string | null;
  pending: number;
};
type Detail = CampaignBrief & {
  audience: { groups: string[]; users: string[]; externals: { name: string; email: string }[] };
  groupNames: string[];
  reviewers: Reviewer[];
  items: (TrainingItem | ReviewItem)[];
  openWork: { en: string; de: string }[];
};
type TrainingView = {
  kind: 'training';
  id: string;
  name: string;
  status: string;
  closed: boolean;
  due: string | null;
  message: string;
  selfDeclare: boolean;
  completedOn: string | null;
  orgName: string;
  locale: 'en' | 'de';
  training: { title: string; description: string; url: string | null; duration: number | null } | null;
};
type ReviewView = {
  kind: 'access_review';
  id: string;
  title: string;
  message: string;
  due: string | null;
  closed: boolean;
  orgName: string;
  locale: 'en' | 'de';
  systems: { id: string; ref: string; title: string }[];
  items: ReviewItem[];
};
type ImportRow = { line: number; email: string; name: string; action: string; status?: string; errors: string[] };
type ImportResult = {
  dryRun: boolean;
  rows?: ImportRow[];
  counts: Record<string, number>;
  perPerson?: boolean;
  people?: number;
  loaded?: number;
};

const DECISIONS: Record<string, [string, string]> = {
  keep: ['green', 'Keep'],
  remove: ['red', 'Remove'],
  change: ['amber', 'Change'],
  not_sure: ['gray', 'Not sure'],
};
const ACTIONS: Record<string, [string, string]> = {
  complete: ['green', 'Completes'],
  update: ['blue', 'Updates'],
  add: ['purple', 'Adds and completes'],
  unchanged: ['gray', 'Unchanged'],
  not_assigned: ['amber', 'Not assigned'],
  error: ['red', 'Error'],
};
const isPhishing = (c: Pick<CampaignBrief, 'options'>) => !!c.options?.phishing;
const days = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const invalidate = (qc: ReturnType<typeof useQueryClient>) =>
  ['campaigns', 'campaign', 'record', 'records', 'my-work', 'checks'].forEach((k) => {
    void qc.invalidateQueries({ queryKey: [k] });
  });

export function CampaignStatus({ c }: { c: CampaignBrief }) {
  if (c.status === 'draft') return <Badge color="amber">{t('Draft')}</Badge>;
  if (c.status === 'closed') return <Badge>{t('Closed')}</Badge>;
  if (c.overdue) return <Badge color="red">{t('Overdue')}</Badge>;
  return <Badge color="blue">{t('Running')}</Badge>;
}

function Bar({ value, total, label }: { value: number; total: number; label?: string }) {
  const pct = total ? Math.round((100 * value) / total) : 0;
  return (
    <div className="flex items-center gap-3">
      <div
        className="h-2 flex-1 rounded-full bg-zinc-100 dark:bg-zinc-800"
        role="img"
        aria-label={`${value} / ${total}`}
      >
        <div className="h-full rounded-full bg-brand-500" style={{ width: `${pct}%` }} />
      </div>
      <span className="w-28 shrink-0 text-right text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
        <span className="font-medium text-zinc-900 dark:text-zinc-100">{value}</span> / {total}
        {label ? ` ${label}` : ` · ${pct}%`}
      </span>
    </div>
  );
}

/** One line of figures under a campaign, depending on its kind. */
function Figures({ c }: { c: CampaignBrief }) {
  const n = c.counts as Record<string, number>;
  if (c.kind === 'access_review') return <Bar value={n.decided ?? 0} total={n.total ?? 0} label={t('decided')} />;
  if (isPhishing(c)) {
    if (!n.sent) return <p className="text-xs text-zinc-500 dark:text-zinc-400">{t('No results imported yet.')}</p>;
    return (
      <p className="text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
        {n.sent} {t('sent')} · {n.clicked} {t('clicked')} ({n.clickRate}%) · {n.submitted} {t('entered data')} ·{' '}
        {n.reported} {t('reported')} ({n.reportRate}%)
      </p>
    );
  }
  return <Bar value={n.completed ?? 0} total={n.total ?? 0} />;
}

export function CampaignRows({ items, compact }: { items: CampaignBrief[]; compact?: boolean }) {
  return (
    <ul className="divide-y">
      {items.map((c) =>
        compact ? (
          <li key={c.id}>
            <Link to={campaignPath(c)} className="block px-5 py-3 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
              <div className="font-medium">{c.title}</div>
              <div className="mt-1 flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                <CampaignStatus c={c} />
                <span>
                  {c.status === 'closed'
                    ? fmtDate(c.closed_at)
                    : c.due_date
                      ? `${t('Due')} ${fmtDate(c.due_date)}`
                      : ''}
                </span>
              </div>
              <div className="mt-2">
                <Figures c={c} />
              </div>
            </Link>
          </li>
        ) : (
          <li key={c.id}>
            <Link to={campaignPath(c)} className="block px-5 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                {c.record && <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">{c.record.ref}</span>}
                {isPhishing(c) && <Fish className="size-4 text-zinc-400" aria-label={t('Phishing simulation')} />}
                <span className="min-w-0 flex-1 truncate font-medium">{c.title}</span>
                <span className="text-xs text-zinc-500 dark:text-zinc-400">
                  {c.status === 'closed'
                    ? `${t('Closed')} ${fmtDate(c.closed_at)}`
                    : c.due_date
                      ? `${t('Due')} ${fmtDate(c.due_date)}`
                      : fmtDate(c.created_at)}
                </span>
                <CampaignStatus c={c} />
              </div>
              <div className="mt-2">
                <Figures c={c} />
              </div>
            </Link>
          </li>
        ),
      )}
    </ul>
  );
}

// ----- the list -----

/** One page per kind: the list, and the button that starts one. */
function CampaignList({ kind }: { kind: Kind }) {
  const { me } = useApp();
  const [starting, setStarting] = useState(false);
  const { data } = useQuery({
    queryKey: ['campaigns', kind],
    queryFn: () => api<CampaignBrief[]>(`/api/campaigns?kind=${kind}`),
  });
  const manage = mayManage(me, kind);
  const training = kind === 'training';
  return (
    <>
      <PageHeader
        title={t(listTitle(kind))}
        subtitle={t(
          training
            ? 'Trainings assigned to people, and phishing simulations. Closing a campaign records evidence on the controls the training covers.'
            : 'The owner of a system confirms who has access to it and with which rights. Closing a review records evidence on the controls of the system.',
        )}
        actions={
          manage && (
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setStarting(true)}>
              {training ? t('Assign a training') : t('Start an access review')}
            </Button>
          )
        }
      />
      {!data ? (
        <Spinner />
      ) : (
        <Card pad={false}>
          {data.length === 0 ? (
            <Empty
              title={t(training ? 'No training campaigns yet.' : 'No access reviews yet.')}
              hint={t(
                training
                  ? 'Record the trainings in the register Trainings, then assign one to people.'
                  : 'Set an access review cycle on the systems in Assets. A review starts by itself 14 days before it is due.',
              )}
            />
          ) : (
            <CampaignRows items={data} />
          )}
        </Card>
      )}
      {starting &&
        (training ? (
          <StartTrainingModal onClose={() => setStarting(false)} />
        ) : (
          <StartReviewModal onClose={() => setStarting(false)} />
        ))}
    </>
  );
}
export const TrainingCampaigns = () => <CampaignList kind="training" />;
export const AccessReviews = () => <CampaignList kind="access_review" />;

/** Addresses from before the two pages were separated, as they stand in bookmarks and in mails that were sent. */
export function OldCampaignAddress({ to }: { to: 'list' | 'review' | 'mine' }) {
  const { id, iid } = useParams();
  const [params] = useSearchParams();
  if (to === 'review') return <Navigate to={`/access-reviews/${id}/review`} replace />;
  if (to === 'mine') return <Navigate to={`/training-campaigns/mine/${iid}`} replace />;
  return <Navigate to={listPath(params.get('kind') === 'access_review' ? 'access_review' : 'training')} replace />;
}

// ----- starting -----

export function StartTrainingModal({ onClose, training }: { onClose: () => void; training?: Rec }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const list = useQuery({
    queryKey: ['records', 'trainings', 'active'],
    queryFn: () => api<{ items: Rec[] }>('/api/records/trainings?status=active&limit=1000'),
    enabled: !training,
  });
  const [recordId, setRecordId] = useState(training?.id ?? '');
  const chosen = training ?? list.data?.items.find((r) => r.id === recordId);
  const phishing = chosen?.data.kind === 'phishing';
  const [a, setA] = useState<AudienceDraft>({ groups: [], users: [], externals: '' });
  const [due, setDue] = useState(days(30));
  const [reminder, setReminder] = useState(7);
  const [follow, setFollow] = useState(true);
  const [self, setSelf] = useState(true);
  const [message, setMessage] = useState('');
  const ext = parseExternals(a.externals);
  const start = useMutation({
    mutationFn: (send: boolean) =>
      api<CampaignBrief>('/api/campaigns', {
        body: {
          kind: 'training',
          recordId: chosen!.id,
          ...(phishing
            ? {}
            : {
                groups: a.groups,
                users: a.users,
                externals: ext,
                dueDate: due || null,
                reminderDays: reminder,
                followGroups: follow,
                message,
                send,
              }),
          options: { selfDeclare: self },
        },
      }),
    onSuccess: (c) => {
      invalidate(qc);
      onClose();
      void nav(campaignPath(c));
    },
    onError: toast.error,
  });
  const empty = !a.groups.length && !a.users.length && !ext.length;
  return (
    <Modal
      wide
      title={t('Assign a training')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          {!phishing && (
            <Button
              loading={start.isPending && start.variables === false}
              disabled={!chosen}
              onClick={() => start.mutate(false)}
            >
              {t('Save as draft')}
            </Button>
          )}
          <Button
            variant="primary"
            icon={phishing ? undefined : <Send className="size-4" />}
            loading={start.isPending && start.variables !== false}
            disabled={!chosen || (!phishing && (empty || ext.some((e) => !e.email)))}
            onClick={() => start.mutate(!phishing)}
          >
            {phishing ? t('Create') : t('Send')}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {!training && (
          <FormRow label={t('Training')} required>
            <select className="input" value={recordId} onChange={(e) => setRecordId(e.target.value)}>
              <option value="">{t('Choose…')}</option>
              {(list.data?.items ?? []).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.ref} {r.title}
                </option>
              ))}
            </select>
          </FormRow>
        )}
        {phishing ? (
          <p className="rounded-lg bg-zinc-50 p-3 text-sm dark:bg-zinc-950/40">
            {t(
              'A phishing simulation runs in Microsoft Defender or another tool. This campaign takes its results: import them from Defender or as CSV once the simulation has ended.',
            )}
          </p>
        ) : (
          <>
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
                placeholder={t('Optional. Why this training matters.')}
              />
            </FormRow>
            <div className="flex flex-col gap-2">
              <Toggle checked={self} onChange={setSelf} label={t('People confirm completion themselves (sealed)')} />
              {a.groups.length > 0 && (
                <Toggle
                  checked={follow}
                  onChange={setFollow}
                  label={t('Also assign it to people who join these groups later')}
                />
              )}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

export function StartReviewModal({ onClose, asset }: { onClose: () => void; asset?: Rec }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const list = useQuery({
    queryKey: ['records', 'assets', 'open'],
    queryFn: () => api<{ items: Rec[] }>('/api/records/assets?open=1&limit=1000'),
  });
  const [byManager, setByManager] = useState(false);
  const [assetId, setAssetId] = useState(asset?.id ?? '');
  const [assets, setAssets] = useState<string[]>(asset ? [asset.id] : []);
  const [reviewer, setReviewer] = useState('');
  const [externals, setExternals] = useState(false);
  const [privileged, setPrivileged] = useState(false);
  const [due, setDue] = useState(days(21));
  const [message, setMessage] = useState('');
  const start = useMutation({
    mutationFn: () =>
      api<CampaignBrief>('/api/campaigns', {
        body: {
          kind: 'access_review',
          recordId: byManager ? undefined : assetId,
          dueDate: due || null,
          message,
          options: {
            byManager,
            assets: byManager ? assets : undefined,
            reviewerEmail: byManager ? undefined : reviewer || undefined,
            externalReviewers: externals,
            privileged,
          },
        },
      }),
    onSuccess: (c) => {
      invalidate(qc);
      onClose();
      void nav(campaignPath(c));
    },
    onError: toast.error,
  });
  const options = list.data?.items ?? [];
  return (
    <Modal
      wide
      title={t('Start an access review')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button
            variant="primary"
            loading={start.isPending}
            disabled={byManager ? !assets.length : !assetId}
            onClick={() => start.mutate()}
          >
            {t('Create draft')}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <p className="rounded-lg bg-zinc-50 p-3 text-sm dark:bg-zinc-950/40">
          {t(
            'The review starts as a draft. Load the accounts, check them, then send it: the accounts are frozen when it is sent.',
          )}
        </p>
        <Toggle
          checked={byManager}
          onChange={setByManager}
          label={t('Review by manager: each line manager reviews the accounts of their own people')}
        />
        {byManager ? (
          <FormRow
            label={`${t('Systems')} (${assets.length})`}
            hint={t('The manager of each person comes from Entra ID (SCIM) or is set under Users.')}
          >
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border p-2">
              {options.map((r) => (
                <label key={r.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="accent-brand-600"
                    checked={assets.includes(r.id)}
                    onChange={(e) => setAssets(e.target.checked ? [...assets, r.id] : assets.filter((x) => x !== r.id))}
                  />
                  <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">{r.ref}</span>
                  {r.title}
                </label>
              ))}
            </div>
          </FormRow>
        ) : (
          <>
            <FormRow label={t('System')} required>
              <select className="input" value={assetId} onChange={(e) => setAssetId(e.target.value)} disabled={!!asset}>
                <option value="">{t('Choose…')}</option>
                {options.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.ref} {r.title}
                  </option>
                ))}
              </select>
            </FormRow>
            <FormRow
              label={t('Reviewer')}
              hint={t(
                'Email address. Empty: the reviewer set on the asset, else its owner. Nobody reviews their own account.',
              )}
            >
              <input type="email" className="input" value={reviewer} onChange={(e) => setReviewer(e.target.value)} />
            </FormRow>
          </>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormRow label={t('Due date')}>
            <input type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} />
          </FormRow>
        </div>
        <FormRow label={t('Message in the email')}>
          <textarea className="input" rows={2} value={message} onChange={(e) => setMessage(e.target.value)} />
        </FormRow>
        <div className="flex flex-col gap-2">
          <Toggle
            checked={privileged}
            onChange={setPrivileged}
            label={t('All accounts are privileged (for example an admin group)')}
          />
          <Toggle
            checked={externals}
            onChange={setExternals}
            label={t('Allow reviewers outside the organisation: they get a personal link')}
          />
        </div>
      </div>
    </Modal>
  );
}

// ----- one campaign -----

function ImportModal({ c, onClose }: { c: Detail; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [csv, setCsv] = useState('');
  const [addMissing, setAddMissing] = useState(false);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const review = c.kind === 'access_review';
  const run = useMutation({
    mutationFn: (dryRun: boolean) =>
      api<ImportResult>(`/api/campaigns/${c.id}/import`, { body: { csv, dryRun, addMissing } }),
    onSuccess: (r, dryRun) => {
      if (dryRun && !review) {
        setPreview(r);
        return;
      }
      invalidate(qc);
      toast.ok(t('Saved'));
      onClose();
    },
    onError: toast.error,
  });
  const read = (f: File) => {
    const r = new FileReader();
    r.onload = () => {
      setCsv(String(r.result ?? ''));
      setPreview(null);
    };
    r.readAsText(f);
  };
  const hint = review
    ? t('Columns: account (or email, UPN), name, entitlement (role, group), privileged, last sign-in.')
    : isPhishing(c)
      ? t(
          'Columns: email, opened, clicked, submitted (entered data), reported. Without per-person results only the counts are kept.',
        )
      : t(
          'Columns: email, completed (date), score, passed, status (completed, failed, exempt). German column names work too.',
        );
  return (
    <Modal
      wide
      title={review ? t('Upload accounts') : t('Import results')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          {!review && (
            <Button
              loading={run.isPending && run.variables === true}
              disabled={!csv.trim()}
              onClick={() => run.mutate(true)}
            >
              {t('Preview')}
            </Button>
          )}
          <Button
            variant="primary"
            loading={run.isPending && run.variables === false}
            disabled={!csv.trim() || (!review && !preview)}
            onClick={() => run.mutate(false)}
          >
            {t('Save')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-zinc-600 dark:text-zinc-400">{hint}</p>
        <input
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => e.target.files?.[0] && read(e.target.files[0])}
          className="text-sm"
        />
        <textarea
          className="input font-mono text-xs"
          rows={6}
          value={csv}
          onChange={(e) => {
            setCsv(e.target.value);
            setPreview(null);
          }}
          placeholder="email,completed,score"
        />
        {!review && !isPhishing(c) && (
          <Toggle
            checked={addMissing}
            onChange={(v) => {
              setAddMissing(v);
              setPreview(null);
            }}
            label={t('Add people who are not assigned yet')}
          />
        )}
        {preview && (
          <div className="space-y-2">
            {preview.rows ? (
              <>
                <div className="flex flex-wrap gap-2 text-xs">
                  {Object.entries(preview.counts)
                    .filter(([, n]) => n > 0)
                    .map(([k, n]) => {
                      const key = k === 'notAssigned' ? 'not_assigned' : k;
                      return (
                        <Badge key={k} color={ACTIONS[key]?.[0]}>
                          {t(ACTIONS[key]?.[1] ?? k)}: {n}
                        </Badge>
                      );
                    })}
                </div>
                <div className="max-h-64 overflow-y-auto rounded-lg border">
                  <table className="w-full text-xs">
                    <tbody className="divide-y">
                      {preview.rows.map((r) => (
                        <tr key={r.line}>
                          <td className="td w-10 text-zinc-500 dark:text-zinc-400">{r.line}</td>
                          <td className="td">
                            {r.email}
                            {r.name && <span className="text-zinc-500 dark:text-zinc-400"> · {r.name}</span>}
                          </td>
                          <td className="td">
                            <Badge color={ACTIONS[r.action]?.[0]}>{t(ACTIONS[r.action]?.[1] ?? r.action)}</Badge>
                          </td>
                          <td className="td text-red-600">{r.errors.join(' ')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <p className="text-sm tabular-nums">
                {preview.counts.sent} {t('sent')} · {preview.counts.clicked} {t('clicked')} · {preview.counts.submitted}{' '}
                {t('entered data')} · {preview.counts.reported} {t('reported')}
                {preview.perPerson ? ` · ${preview.people} ${t('people are kept')}` : ` · ${t('counts only')}`}
              </p>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

function LoadAccountsModal({ c, onClose }: { c: Detail; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [source, setSource] = useState('');
  const [ref, setRef] = useState('');
  const [url, setUrl] = useState('');
  const [itemsPath, setItemsPath] = useState('value');
  const [nextPath, setNextPath] = useState('');
  const [map, setMap] = useState({
    account: 'userPrincipalName',
    display_name: 'displayName',
    entitlement: '',
    privileged: '',
    last_sign_in: '',
  });
  const load = useMutation({
    mutationFn: () =>
      api<{ loaded: number }>(`/api/campaigns/${c.id}/load`, {
        body:
          source === 'http'
            ? {
                source,
                request: { url },
                itemsPath,
                nextPath: nextPath || undefined,
                map: Object.fromEntries(Object.entries(map).filter(([, v]) => v)),
              }
            : { source: source || undefined, ref: ref || undefined },
      }),
    onSuccess: (r) => {
      invalidate(qc);
      toast.ok(`${r.loaded} ${t('accounts loaded')}`);
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal
      wide
      title={t('Load accounts')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button variant="primary" loading={load.isPending} onClick={() => load.mutate()}>
            {t('Load')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormRow label={t('Source')}>
          <select className="input" value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">{t('As set on the asset')}</option>
            <option value="entra_group">{t('Entra ID group')}</option>
            <option value="entra_app">{t('Entra ID enterprise application')}</option>
            <option value="http">{t('HTTP request (any API)')}</option>
            <option value="copy">{t('Copy of the last review')}</option>
          </select>
        </FormRow>
        {(source === 'entra_group' || source === 'entra_app') && (
          <FormRow
            label={t('Object ID')}
            hint={t(
              'Empty: the one set on the asset. Needs the Microsoft 365 connection with GroupMember.Read.All or Application.Read.All.',
            )}
          >
            <input className="input font-mono" value={ref} onChange={(e) => setRef(e.target.value)} />
          </FormRow>
        )}
        {source === 'http' && (
          <>
            <FormRow
              label="URL"
              hint={t(
                'A GET request. Use an HTTP connection under Settings for sign-in; the request is kept for the next review.',
              )}
            >
              <input
                className="input font-mono"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://"
              />
            </FormRow>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormRow label={t('Items at')}>
                <input className="input font-mono" value={itemsPath} onChange={(e) => setItemsPath(e.target.value)} />
              </FormRow>
              <FormRow label={t('Next page at')}>
                <input
                  className="input font-mono"
                  value={nextPath}
                  onChange={(e) => setNextPath(e.target.value)}
                  placeholder="@odata.nextLink"
                />
              </FormRow>
              {(Object.keys(map) as (keyof typeof map)[]).map((k) => (
                <FormRow
                  key={k}
                  label={t(
                    (
                      {
                        account: 'Account',
                        display_name: 'Name',
                        entitlement: 'Entitlement',
                        privileged: 'Privileged',
                        last_sign_in: 'Last sign-in',
                      } as const
                    )[k],
                  )}
                >
                  <input
                    className="input font-mono"
                    value={map[k]}
                    onChange={(e) => setMap({ ...map, [k]: e.target.value })}
                  />
                </FormRow>
              ))}
            </div>
          </>
        )}
        {source === 'copy' && (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {t(
              "Takes the accounts of the last closed review, without those that were removed, and shows each one's earlier decision.",
            )}
          </p>
        )}
      </div>
    </Modal>
  );
}

function DefenderModal({ c, onClose }: { c: Detail; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, error } = useQuery({
    queryKey: ['defender-simulations'],
    queryFn: () =>
      api<{ id: string; name: string; status: string | null; launched: string | null }[]>(
        '/api/campaigns/defender/simulations',
      ),
  });
  const [sim, setSim] = useState('');
  const run = useMutation({
    mutationFn: () => api<ImportResult>(`/api/campaigns/${c.id}/defender`, { body: { simulationId: sim } }),
    onSuccess: () => {
      invalidate(qc);
      toast.ok(t('Saved'));
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal
      title={t('Import from Microsoft Defender')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button variant="primary" disabled={!sim} loading={run.isPending} onClick={() => run.mutate()}>
            {t('Import')}
          </Button>
        </>
      }
    >
      {error ? (
        <p className="text-sm text-red-600">{errorText(error)}</p>
      ) : !data ? (
        <Spinner />
      ) : data.length === 0 ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">{t('No simulations found.')}</p>
      ) : (
        <div className="space-y-1">
          {data.map((s) => (
            <label
              key={s.id}
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800"
            >
              <input
                type="radio"
                name="sim"
                className="accent-brand-600"
                checked={sim === s.id}
                onChange={() => setSim(s.id)}
              />
              <span className="flex-1">{s.name}</span>
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                {fmtDate(s.launched)} · {s.status}
              </span>
            </label>
          ))}
        </div>
      )}
      <p className="mt-3 text-xs text-zinc-500 dark:text-zinc-400">
        {t('Needs the Microsoft 365 connection with the permission AttackSimulation.Read.All.')}
      </p>
    </Modal>
  );
}

function FollowUpModal({ c, onClose }: { c: Detail; onClose: () => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ['records', 'trainings', 'active'],
    queryFn: () => api<{ items: Rec[] }>('/api/records/trainings?status=active&limit=1000'),
  });
  const [training, setTraining] = useState('');
  const [due, setDue] = useState(days(14));
  const run = useMutation({
    mutationFn: () =>
      api<CampaignBrief>(`/api/campaigns/${c.id}/follow-up`, { body: { trainingId: training, dueDate: due } }),
    onSuccess: (n) => {
      invalidate(qc);
      onClose();
      void nav(`/campaigns/${n.id}`);
    },
    onError: toast.error,
  });
  return (
    <Modal
      title={t('Training for everyone who clicked')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button variant="primary" disabled={!training} loading={run.isPending} onClick={() => run.mutate()}>
            {t('Send')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormRow label={t('Training')}>
          <select className="input" value={training} onChange={(e) => setTraining(e.target.value)}>
            <option value="">{t('Choose…')}</option>
            {(list.data?.items ?? [])
              .filter((r) => r.data.kind !== 'phishing')
              .map((r) => (
                <option key={r.id} value={r.id}>
                  {r.ref} {r.title}
                </option>
              ))}
          </select>
        </FormRow>
        <FormRow label={t('Due date')}>
          <input type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} />
        </FormRow>
      </div>
    </Modal>
  );
}

export function CampaignPage() {
  const { id } = useParams();
  const { me } = useApp();
  const qc = useQueryClient();
  const nav = useNavigate();
  const { pathname } = useLocation();
  const toast = useToast();
  const [dialog, setDialog] = useState<'people' | 'import' | 'load' | 'defender' | 'follow' | null>(null);
  const [a, setA] = useState<AudienceDraft>({ groups: [], users: [], externals: '' });
  const [only, setOnly] = useState<'all' | 'open' | 'done'>('all');
  const { data: c, error } = useQuery({
    queryKey: ['campaign', id],
    queryFn: () => api<Detail>(`/api/campaigns/${id}`),
  });
  const call = (path: string, body: unknown = {}, method?: string) =>
    api(`/api/campaigns/${id}${path}`, { body: method ? undefined : body, method });
  const send = useMutation({
    mutationFn: () => call('/send'),
    onSuccess: () => {
      invalidate(qc);
      toast.ok(t('Sent'));
    },
    onError: toast.error,
  });
  const remind = useMutation({
    mutationFn: (targetId?: string) => api<{ sent: number }>(`/api/campaigns/${id}/remind`, { body: { targetId } }),
    onSuccess: (r) => {
      invalidate(qc);
      toast.ok(`${r.sent} ${t('reminders sent')}`);
    },
    onError: toast.error,
  });
  const close = useMutation({
    mutationFn: (force: boolean) => call('/close', { force }),
    onSuccess: () => {
      invalidate(qc);
      toast.ok(t('Closed'));
    },
    onError: toast.error,
  });
  const remove = useMutation({
    mutationFn: () => call('', undefined, 'DELETE'),
    onSuccess: () => {
      invalidate(qc);
      void nav(listPath(c?.kind ?? 'training'));
    },
    onError: toast.error,
  });
  const drop = useMutation({
    mutationFn: (iid: string) => call(`/items/${iid}`, undefined, 'DELETE'),
    onSuccess: () => invalidate(qc),
    onError: toast.error,
  });
  const extend = useMutation({
    mutationFn: () => call('/people', { groups: a.groups, users: a.users, externals: parseExternals(a.externals) }),
    onSuccess: () => {
      invalidate(qc);
      setDialog(null);
      setA({ groups: [], users: [], externals: '' });
    },
    onError: toast.error,
  });
  if (error)
    return (
      <Empty
        title={t('Page not found')}
        action={
          <Link to={pathname.startsWith('/access-reviews') ? '/access-reviews' : '/training-campaigns'}>
            <Button>{t('Back')}</Button>
          </Link>
        }
      />
    );
  if (!c) return <Spinner />;
  // An address of the other page, or one from before the pages were separated, leads to where the campaign belongs.
  if (pathname !== campaignPath(c)) return <Navigate to={campaignPath(c)} replace />;
  const manage = mayManage(me, c.kind);
  const running = c.status === 'active';
  const review = c.kind === 'access_review';
  const phishing = isPhishing(c);
  const n = c.counts as Record<string, number>;
  const iReview = review && c.reviewers.some((r) => r.user_id === me.id && r.pending > 0) && running;
  const closeIt = async () => {
    if (c.openWork.length) {
      if (
        await ask({
          title: t('Close with open work?'),
          body: `${c.openWork.map(L).join('; ')}. ${t('What is open is recorded with the evidence.')}`,
          action: t('Close anyway'),
          danger: true,
        })
      )
        close.mutate(true);
    } else if (await ask(t('Close this campaign? Evidence is recorded on the controls it covers.')))
      close.mutate(false);
  };
  const evidence = c.results.evidence ?? [];
  // A campaign has items of one sort, which its kind says: the accounts of an access review, or the people of a
  // training. Below, the list is read as the one or the other where it is drawn.
  const items = c.items.filter(
    (i) =>
      only === 'all' ||
      (only === 'open'
        ? ['assigned', 'overdue', 'pending'].includes(i.status)
        : !['assigned', 'overdue', 'pending'].includes(i.status)),
  );
  return (
    <>
      <Link
        to={listPath(c.kind)}
        className="no-print mb-3 inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 dark:text-zinc-400"
      >
        <ArrowLeft className="size-4" />
        {t(listTitle(c.kind))}
      </Link>
      <PageHeader
        title={c.title}
        subtitle={
          <>
            {c.record && (
              <>
                <Link
                  className="text-brand-600 underline dark:text-brand-400"
                  to={`/m/${c.record.module}/${c.record.id}`}
                >
                  {c.record.ref} {c.record.title}
                </Link>{' '}
                ·{' '}
              </>
            )}
            {t('Started')} {fmtDate(c.created_at)}
            {c.created_by_name ? ` · ${c.created_by_name}` : ''}
            {c.due_date ? ` · ${t('Due')} ${fmtDate(c.due_date)}` : ''}
          </>
        }
        actions={
          <>
            {iReview && (
              <Link to={`${campaignPath(c)}/review`}>
                <Button variant="primary" icon={<ShieldCheck className="size-4" />}>
                  {t('Review my accounts')}
                </Button>
              </Link>
            )}
            {manage && c.status === 'draft' && review && (
              <Button icon={<Upload className="size-4" />} onClick={() => setDialog('load')}>
                {t('Load accounts')}
              </Button>
            )}
            {manage && c.status === 'draft' && review && c.record && (
              <Button icon={<Upload className="size-4" />} onClick={() => setDialog('import')}>
                CSV
              </Button>
            )}
            {manage && c.status === 'draft' && !phishing && (
              <Button
                variant="primary"
                icon={<Send className="size-4" />}
                loading={send.isPending}
                disabled={!c.items.length}
                onClick={async () => {
                  if (
                    await ask(
                      t(
                        review
                          ? 'Send the review? The accounts are frozen and each reviewer gets an email.'
                          : 'Send the training? Everyone gets an email.',
                      ),
                    )
                  )
                    send.mutate();
                }}
              >
                {t('Send')}
              </Button>
            )}
            {manage && c.status === 'draft' && (
              <Button
                variant="ghost"
                icon={<Trash2 className="size-4" />}
                onClick={async () => {
                  if (await ask(t('Delete this draft?'))) remove.mutate();
                }}
              >
                {t('Delete')}
              </Button>
            )}
            {manage && running && !phishing && (review ? n.pending > 0 : n.open > 0) && (
              <Button
                icon={<BellRing className="size-4" />}
                loading={remind.isPending && !remind.variables}
                onClick={() => remind.mutate(undefined)}
              >
                {t('Remind all')}
              </Button>
            )}
            {manage && running && !review && !phishing && (
              <Button icon={<UserPlus className="size-4" />} onClick={() => setDialog('people')}>
                {t('Add people')}
              </Button>
            )}
            {manage && running && !review && (
              <Button icon={<Upload className="size-4" />} onClick={() => setDialog('import')}>
                {t('Import')}
              </Button>
            )}
            {manage && phishing && c.status !== 'closed' && (
              <Button icon={<Fish className="size-4" />} onClick={() => setDialog('defender')}>
                Defender
              </Button>
            )}
            {manage && phishing && c.status === 'draft' && (
              <Button icon={<Upload className="size-4" />} onClick={() => setDialog('import')}>
                CSV
              </Button>
            )}
            {manage && phishing && c.items.some((i) => 'clicked' in i && (i.clicked || i.submitted)) && (
              <Button onClick={() => setDialog('follow')}>{t('Follow-up training')}</Button>
            )}
            {c.items.length > 0 && (
              <a href={`/api/campaigns/${c.id}/export.csv`}>
                <Button icon={<Download className="size-4" />}>CSV</Button>
              </a>
            )}
            {manage && running && (
              <Button variant="ghost" loading={close.isPending} onClick={closeIt}>
                {t('Close')}
              </Button>
            )}
          </>
        }
      />

      <Card className="mb-6">
        <div className="flex flex-wrap items-center gap-6">
          {review ? (
            <>
              <Stat value={`${n.decided} / ${n.total}`} label={t('decided')} />
              <Stat value={n.keep} label={t('kept')} />
              <Stat value={n.remove} label={t('removed')} />
              <Stat value={n.change} label={t('changed')} />
              <Stat value={n.removalsOpen} label={t('removals open')} warn={n.removalsOpen > 0} />
            </>
          ) : phishing ? (
            <>
              <Stat value={n.sent} label={t('sent')} />
              <Stat value={`${n.clickRate}%`} label={t('clicked')} warn={n.clickRate > 10} />
              <Stat value={n.submitted} label={t('entered data')} warn={n.submitted > 0} />
              <Stat value={`${n.reportRate}%`} label={t('reported')} />
            </>
          ) : (
            <>
              <Stat value={`${n.rate}%`} label={`${n.completed} / ${n.total} ${t('completed')}`} />
              {n.overdue > 0 && <Stat value={n.overdue} label={t('overdue')} warn />}
              {n.failed > 0 && <Stat value={n.failed} label={t('failed')} warn />}
              {n.averageScore !== null && <Stat value={`${n.averageScore}%`} label={t('average score')} />}
            </>
          )}
          <div className="ml-auto">
            <CampaignStatus c={c} />
          </div>
        </div>
        {(c.groupNames.length > 0 ||
          c.message ||
          (running && c.openWork.length > 0) ||
          evidence.length > 0 ||
          (phishing && !c.items.length && n.sent > 0)) && (
          <div className="mt-4 space-y-1 border-t pt-4 text-sm text-zinc-600 dark:text-zinc-400">
            {c.groupNames.length > 0 && (
              <p>
                {t('Groups')}: {c.groupNames.join(', ')}
                {c.follow_groups ? ` (${t('new members are added')})` : ''}
              </p>
            )}
            {c.message && <p className="whitespace-pre-wrap">{c.message}</p>}
            {running && c.openWork.length > 0 && (
              <p className="text-amber-700 dark:text-amber-400">
                {t('Open before closing')}: {c.openWork.map(L).join('; ')}
              </p>
            )}
            {evidence.length > 0 && (
              <p className="flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="size-4" />
                {t('Evidence on the covered controls')}: {evidence.length}
                {c.results.nextCampaign && (
                  <>
                    {' '}
                    ·{' '}
                    <Link className="underline" to={`${listPath(c.kind)}/${c.results.nextCampaign}`}>
                      {t('Next cycle')}
                    </Link>
                  </>
                )}
              </p>
            )}
            {phishing && !c.items.length && n.sent > 0 && (
              <p>{t('Only the counts are kept. Per-person results can be allowed under Settings, Training.')}</p>
            )}
          </div>
        )}
      </Card>

      {review && c.reviewers.length > 0 && (
        <Card pad={false} title={t('Reviewers')} className="mb-6">
          <ul className="divide-y">
            {c.reviewers.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{r.name || r.email}</span>{' '}
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">{r.email}</span>
                  {r.external && (
                    <span className="ml-2">
                      <Badge color="purple">{t('External')}</Badge>
                    </span>
                  )}
                </span>
                <span className="text-xs text-zinc-500 dark:text-zinc-400">
                  {r.pending ? `${r.pending} ${t('open')}` : t('Done')}
                  {r.reminders > 0 ? ` · ${r.reminders} × ${t('reminded')}` : ''}
                </span>
                {manage && running && r.pending > 0 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={remind.isPending && remind.variables === r.id}
                    onClick={() => remind.mutate(r.id)}
                  >
                    {t('Remind')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card
        pad={false}
        title={review ? t('Accounts') : t('People')}
        actions={
          <div className="flex rounded-lg border p-0.5 text-xs">
            {(['all', 'open', 'done'] as const).map((k) => (
              <button
                key={k}
                onClick={() => setOnly(k)}
                className={cx(
                  'rounded-md px-2.5 py-1',
                  only === k ? 'bg-zinc-100 font-medium dark:bg-zinc-800' : 'text-zinc-500 dark:text-zinc-400',
                )}
              >
                {t(k === 'all' ? 'All' : k === 'open' ? 'Open' : 'Done')}
              </button>
            ))}
          </div>
        }
      >
        {c.items.length === 0 ? (
          <Empty
            title={
              review
                ? t('No accounts loaded yet.')
                : phishing
                  ? t('No per-person results.')
                  : t('Nobody is assigned yet.')
            }
          />
        ) : (
          <div className="overflow-x-auto">
            {review ? (
              <ReviewTable items={items as ReviewItem[]} showReviewer />
            ) : (
              <table className="w-full">
                <thead>
                  <tr className="border-b">
                    <th className="th">{t('Name')}</th>
                    <th className="th">{t('Status')}</th>
                    {phishing ? (
                      <th className="th">{t('Result')}</th>
                    ) : (
                      <>
                        <th className="th">{t('Due')}</th>
                        <th className="th">{t('Completed')}</th>
                        <th className="th">{t('Source')}</th>
                      </>
                    )}
                    <th className="th" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(items as TrainingItem[]).map((i) => (
                    <tr key={i.id}>
                      <td className="td">
                        <div className="font-medium">{i.name || i.email}</div>
                        <div className="text-xs text-zinc-500 dark:text-zinc-400">{i.email}</div>
                      </td>
                      <td className="td">
                        <ItemStatus i={i} />
                      </td>
                      {phishing ? (
                        <td className="td text-xs">
                          {[i.clicked && t('clicked'), i.submitted && t('entered data'), i.reported && t('reported')]
                            .filter(Boolean)
                            .join(', ') || (i.opened ? t('opened') : '—')}
                        </td>
                      ) : (
                        <>
                          <td
                            className={cx(
                              'td text-xs tabular-nums',
                              i.overdue && 'font-medium text-red-600 dark:text-red-400',
                            )}
                          >
                            {fmtDate(i.due)}
                          </td>
                          <td className="td text-xs tabular-nums">
                            {fmtDate(i.completed_on)}
                            {i.score !== null && ` · ${i.score}%`}
                          </td>
                          <td className="td text-xs text-zinc-500 dark:text-zinc-400">
                            {i.sealed ? (
                              <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                                <ShieldCheck className="size-3.5" />
                                {t('Confirmed by the person')}
                              </span>
                            ) : i.source ? (
                              `${t(i.source === 'import' ? 'Import' : i.source === 'trainer' ? 'Trainer' : i.source === 'lms' ? 'Learning platform' : i.source)}${i.recorded_by ? ` · ${i.recorded_by}` : ''}`
                            ) : (
                              ''
                            )}
                          </td>
                        </>
                      )}
                      <td className="td text-right whitespace-nowrap">
                        {manage && running && !phishing && ['assigned', 'overdue'].includes(i.status) && (
                          <>
                            <Button
                              size="sm"
                              variant="ghost"
                              loading={remind.isPending && remind.variables === i.id}
                              onClick={() => remind.mutate(i.id)}
                            >
                              {t('Remind')}
                            </Button>
                            <button
                              aria-label={t('Remove')}
                              className="rounded p-1 align-middle text-zinc-400 hover:text-red-600"
                              onClick={() => drop.mutate(i.id)}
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
            )}
          </div>
        )}
      </Card>
      {dialog === 'people' && (
        <Modal
          wide
          title={t('Add people')}
          onClose={() => setDialog(null)}
          footer={
            <>
              <Button onClick={() => setDialog(null)}>{t('Cancel')}</Button>
              <Button
                variant="primary"
                icon={<Plus className="size-4" />}
                loading={extend.isPending}
                onClick={() => extend.mutate()}
              >
                {t('Send')}
              </Button>
            </>
          }
        >
          <AudienceFields a={a} set={setA} />
        </Modal>
      )}
      {dialog === 'import' && <ImportModal c={c} onClose={() => setDialog(null)} />}
      {dialog === 'load' && <LoadAccountsModal c={c} onClose={() => setDialog(null)} />}
      {dialog === 'defender' && <DefenderModal c={c} onClose={() => setDialog(null)} />}
      {dialog === 'follow' && <FollowUpModal c={c} onClose={() => setDialog(null)} />}
    </>
  );
}

const Stat = ({ value, label, warn }: { value: number | string; label: string; warn?: boolean }) => (
  <div>
    <div className={cx('text-2xl font-semibold tabular-nums', warn && 'text-red-600 dark:text-red-400')}>{value}</div>
    <div className="text-xs text-zinc-500 dark:text-zinc-400">{label}</div>
  </div>
);

function ItemStatus({ i }: { i: { status: string; overdue?: boolean } }) {
  if (i.status === 'completed') return <Badge color="green">{t('Completed')}</Badge>;
  if (i.status === 'failed') return <Badge color="red">{t('Failed')}</Badge>;
  if (i.status === 'exempt') return <Badge>{t('Exempt')}</Badge>;
  if (i.status === 'overdue' || i.overdue) return <Badge color="red">{t('Overdue')}</Badge>;
  return <Badge color="blue">{t('Open')}</Badge>;
}

function ReviewTable({
  items,
  showReviewer,
  pick,
}: {
  items: ReviewItem[];
  showReviewer?: boolean;
  pick?: {
    value: Record<string, { decision: string; note: string }>;
    set: (id: string, v: { decision: string; note: string } | null) => void;
    me?: string;
  };
}) {
  return (
    <table className="w-full">
      <thead>
        <tr className="border-b">
          <th className="th">{t('Account')}</th>
          <th className="th">{t('Entitlement')}</th>
          <th className="th">{t('Last sign-in')}</th>
          {showReviewer && <th className="th">{t('Reviewer')}</th>}
          <th className="th">{t('Decision')}</th>
        </tr>
      </thead>
      <tbody className="divide-y">
        {items.map((i) => {
          const chosen = pick?.value[i.id];
          const own = !!pick?.me && i.user_id === pick.me;
          return (
            <tr key={i.id} className={cx(i.enabled === false && 'bg-amber-50/50 dark:bg-amber-500/5')}>
              <td className="td">
                <div className="font-medium">
                  {i.display_name}
                  {i.privileged && (
                    <span className="ml-2 align-middle">
                      <Badge color="red">{t('Privileged')}</Badge>
                    </span>
                  )}
                  {i.enabled === false && (
                    <span className="ml-2 align-middle">
                      <Badge color="amber">{t('Disabled')}</Badge>
                    </span>
                  )}
                </div>
                <div className="text-xs text-zinc-500 dark:text-zinc-400">
                  {i.account} · {i.asset.ref} {i.asset.title}
                </div>
                {i.previous && (
                  <div className="text-xs text-zinc-500 dark:text-zinc-400">
                    {t('Last review')}: {t(DECISIONS[i.previous.decision]?.[1] ?? i.previous.decision)}
                    {i.previous.note ? `, ${i.previous.note}` : ''}
                  </div>
                )}
                {i.escalated.map((e, n) => (
                  <div key={n} className="text-xs text-amber-700 dark:text-amber-400">
                    {e.by}: {e.note}
                  </div>
                ))}
              </td>
              <td className="td text-sm">{i.entitlement ?? '—'}</td>
              <td className="td text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
                {i.last_sign_in ? fmtDate(i.last_sign_in) : '—'}
              </td>
              {showReviewer && (
                <td className="td text-xs text-zinc-500 dark:text-zinc-400">
                  {i.reviewer?.name || i.reviewer?.email || '—'}
                </td>
              )}
              <td className="td">
                {i.status === 'decided' ? (
                  <div className="text-xs">
                    <Badge color={DECISIONS[i.decision!]?.[0]}>{t(DECISIONS[i.decision!]?.[1] ?? i.decision!)}</Badge>
                    {i.note && <div className="mt-1 text-zinc-600 dark:text-zinc-400">{i.note}</div>}
                    <div className="mt-1 text-zinc-500 dark:text-zinc-400">
                      {i.decided_by} · {fmtDateTime(i.decided_at)}
                      {i.sealed && (
                        <ShieldCheck className="ml-1 inline size-3.5 text-emerald-600" aria-label={t('Sealed')} />
                      )}
                    </div>
                    {i.task && (
                      <Link className="text-brand-600 hover:underline dark:text-brand-400" to={`/m/tasks/${i.task.id}`}>
                        {i.task.ref}
                      </Link>
                    )}
                  </div>
                ) : own ? (
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">
                    {t('Your own account: somebody else decides it.')}
                  </span>
                ) : pick ? (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap gap-1">
                      {Object.entries(DECISIONS).map(([k, [color, label]]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() =>
                            pick.set(i.id, chosen?.decision === k ? null : { decision: k, note: chosen?.note ?? '' })
                          }
                          className={cx(
                            'rounded-md border px-2 py-0.5 text-xs',
                            chosen?.decision === k
                              ? `border-transparent font-medium ${color === 'green' ? 'bg-emerald-600 text-white' : color === 'red' ? 'bg-red-600 text-white' : color === 'amber' ? 'bg-amber-500 text-white' : 'bg-zinc-600 text-white'}`
                              : 'text-zinc-600 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-zinc-800',
                          )}
                        >
                          {t(label)}
                        </button>
                      ))}
                    </div>
                    {chosen && chosen.decision !== 'keep' && (
                      <input
                        className="input py-1 text-xs"
                        value={chosen.note}
                        placeholder={t(
                          chosen.decision === 'change'
                            ? 'What is to change (required)'
                            : chosen.decision === 'not_sure'
                              ? 'What is unclear (required)'
                              : 'Note (optional)',
                        )}
                        onChange={(e) => pick.set(i.id, { ...chosen, note: e.target.value })}
                      />
                    )}
                  </div>
                ) : (
                  <Badge color="blue">{t('Open')}</Badge>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** What a reviewer decides on: in the application or by the personal link. */
function Reviewing({
  view,
  submit,
  keepAll,
  busy,
  me,
  askName,
}: {
  view: ReviewView;
  submit: (d: { id: string; decision: string; note: string }[], name: string) => Promise<void>;
  keepAll: (name: string) => Promise<void>;
  busy: boolean;
  me?: string;
  askName?: boolean;
}) {
  const [picked, setPicked] = useState<Record<string, { decision: string; note: string }>>({});
  const [filter, setFilter] = useState<'open' | 'privileged' | 'inactive' | 'all'>('open');
  const [name, setName] = useState('');
  useEffect(() => {
    setPicked({});
  }, [view]);
  const stale = (i: ReviewItem) => i.enabled === false || (!!i.last_sign_in && i.last_sign_in < days(-90));
  const items = view.items.filter(
    (i) =>
      filter === 'all' ||
      (filter === 'open' ? i.status === 'pending' : filter === 'privileged' ? i.privileged : stale(i)),
  );
  const open = view.items.filter((i) => i.status === 'pending' && !(me && i.user_id === me)).length;
  const chosen = Object.entries(picked).map(([id, v]) => ({ id, ...v }));
  const missingNote = chosen.some((c) => (c.decision === 'change' || c.decision === 'not_sure') && !c.note.trim());
  const nameMissing = askName && !name.trim();
  return (
    <div className="space-y-4">
      {view.message && (
        <p className="rounded-lg bg-brand-50 p-4 text-sm whitespace-pre-wrap text-brand-900 dark:bg-brand-500/10 dark:text-brand-200">
          {view.message}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex rounded-lg border p-0.5 text-xs">
          {(['open', 'privileged', 'inactive', 'all'] as const).map((k) => (
            <button
              key={k}
              onClick={() => setFilter(k)}
              className={cx(
                'rounded-md px-2.5 py-1',
                filter === k ? 'bg-zinc-100 font-medium dark:bg-zinc-800' : 'text-zinc-500 dark:text-zinc-400',
              )}
            >
              {t(
                k === 'open'
                  ? 'Open'
                  : k === 'privileged'
                    ? 'Privileged'
                    : k === 'inactive'
                      ? 'Inactive or disabled'
                      : 'All',
              )}
            </button>
          ))}
        </div>
        <span className="text-sm text-zinc-500 dark:text-zinc-400">
          {open} {t('open')}
          {view.due ? ` · ${t('Due')} ${fmtDate(view.due)}` : ''}
        </span>
      </div>
      <Card pad={false}>
        {items.length === 0 ? (
          <Empty title={t('Nothing here.')} />
        ) : (
          <div className="overflow-x-auto">
            <ReviewTable
              items={items}
              pick={
                view.closed
                  ? undefined
                  : {
                      value: picked,
                      set: (id, v) =>
                        setPicked((p) => {
                          const n = { ...p };
                          if (v) n[id] = v;
                          else delete n[id];
                          return n;
                        }),
                      me,
                    }
              }
            />
          </div>
        )}
      </Card>
      {!view.closed && open > 0 && (
        <div className="card sticky bottom-4 flex flex-wrap items-center gap-3 p-4 shadow-lg">
          {askName && (
            <input
              className="input max-w-xs"
              placeholder={t('Your full name')}
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
            />
          )}
          <span className="text-sm text-zinc-500 dark:text-zinc-400">
            {chosen.length} {t('chosen')}
            {missingNote ? ` · ${t('a note is missing')}` : ''}
          </span>
          <div className="ml-auto flex gap-2">
            <Button
              loading={busy}
              disabled={!!nameMissing}
              onClick={async () => {
                if (await ask(t('Keep every account you have not decided? Each decision is sealed with your name.')))
                  await keepAll(name);
              }}
            >
              {t('Keep all remaining')}
            </Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={!chosen.length || missingNote || !!nameMissing}
              onClick={() => submit(chosen, name)}
            >
              {t('Save decisions')}
            </Button>
          </div>
        </div>
      )}
      {view.closed && (
        <div className="card p-5 text-sm text-zinc-500 dark:text-zinc-400">{t('This review has been closed.')}</div>
      )}
      {!view.closed && open === 0 && (
        <div className="card flex items-center gap-2 p-5 text-sm">
          <CheckCircle2 className="size-5 text-emerald-600" />
          {t('Everything is decided. Thank you.')}
        </div>
      )}
    </div>
  );
}

export function ReviewPage() {
  const { id } = useParams();
  const { me } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const { data, error } = useQuery({
    queryKey: ['campaign', 'review', id],
    queryFn: () => api<ReviewView>(`/api/campaigns/${id}/review`),
  });
  const save = useMutation({
    mutationFn: (body: object) =>
      api(`/api/campaigns/${id}/review${'keep' in body ? '/keep-remaining' : ''}`, { body }),
    onSuccess: () => {
      invalidate(qc);
      toast.ok(t('Saved'));
    },
    onError: toast.error,
  });
  if (error)
    return (
      <Empty
        title={
          error instanceof ApiError && error.status === 403
            ? t('You are not a reviewer of this campaign.')
            : t('Page not found')
        }
        action={
          <Link to="/work">
            <Button>{t('Back')}</Button>
          </Link>
        }
      />
    );
  if (!data) return <Spinner />;
  return (
    <>
      <Link
        to="/work"
        className="mb-3 inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 dark:text-zinc-400"
      >
        <ArrowLeft className="size-4" />
        {t('My work')}
      </Link>
      <PageHeader title={data.title} subtitle={data.systems.map((s) => `${s.ref} ${s.title}`).join(', ')} />
      <Reviewing
        view={data}
        me={me.id}
        busy={save.isPending}
        submit={async (d) => {
          await save.mutateAsync({ decisions: d });
        }}
        keepAll={async () => {
          await save.mutateAsync({ keep: true });
        }}
      />
    </>
  );
}

// ----- training for one person -----

function TrainingReader({
  view,
  onConfirm,
  busy,
  askName,
  error,
}: {
  view: TrainingView;
  onConfirm: (name: string, day: string) => void;
  busy: boolean;
  askName: boolean;
  error?: string;
}) {
  const [name, setName] = useState(askName ? view.name : '');
  const [day, setDay] = useState(days(0));
  const [done, setDone] = useState(false);
  const tr = view.training;
  return (
    <div className="space-y-6">
      <article className="card p-6 sm:p-8">
        <h1 className="text-xl font-semibold tracking-tight">{tr?.title ?? t('Training')}</h1>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
          {tr?.duration ? `${tr.duration} ${t('minutes')}` : ''}
          {view.due && view.status !== 'completed'
            ? `${tr?.duration ? ' · ' : ''}${t('Please complete by')} ${fmtDate(view.due)}`
            : ''}
        </p>
        {view.message && <p className="mt-4 text-sm whitespace-pre-wrap">{view.message}</p>}
        {tr?.description && (
          <p className="mt-4 text-sm whitespace-pre-wrap text-zinc-600 dark:text-zinc-400">{tr.description}</p>
        )}
        {tr?.url && (
          <a href={tr.url} target="_blank" rel="noreferrer noopener" className="mt-5 inline-block">
            <Button variant="primary" icon={<ExternalLink className="size-4" />}>
              {t('Open the training')}
            </Button>
          </a>
        )}
      </article>
      {view.status === 'completed' ? (
        <div className="card flex items-start gap-3 border-emerald-300 bg-emerald-50 p-5 dark:border-emerald-800 dark:bg-emerald-500/10">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600" />
          <p className="text-sm font-semibold">
            {t('Completed')} {fmtDate(view.completedOn)}
          </p>
        </div>
      ) : view.closed ? (
        <div className="card p-5 text-sm text-zinc-500 dark:text-zinc-400">{t('This assignment has been closed.')}</div>
      ) : !view.selfDeclare ? (
        <div className="card p-5 text-sm text-zinc-500 dark:text-zinc-400">
          {t('The trainer records your completion.')}
        </div>
      ) : (
        <form
          className="card space-y-4 p-5"
          onSubmit={(e) => {
            e.preventDefault();
            onConfirm(name, day);
          }}
        >
          <label className="flex cursor-pointer items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-brand-600"
              checked={done}
              onChange={(e) => setDone(e.target.checked)}
            />
            <span>{t('I have completed this training.')}</span>
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormRow label={t('Completed on')}>
              <input type="date" className="input" value={day} max={days(0)} onChange={(e) => setDay(e.target.value)} />
            </FormRow>
            {askName && (
              <FormRow label={t('Your full name')} required>
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
              </FormRow>
            )}
          </div>
          {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <Button variant="primary" type="submit" loading={busy} disabled={!done || (askName && !name.trim())}>
            {t('Confirm')}
          </Button>
        </form>
      )}
    </div>
  );
}

export function MyTraining() {
  const { iid } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const { data, error } = useQuery({
    queryKey: ['campaign', 'mine', iid],
    queryFn: () => api<TrainingView>(`/api/campaigns/mine/${iid}`),
  });
  const confirm = useMutation({
    mutationFn: (day: string) =>
      api(`/api/campaigns/mine/${iid}/complete`, { body: { confirm: true, completedOn: day } }),
    onSuccess: () => {
      invalidate(qc);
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
        className="mb-3 inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 dark:text-zinc-400"
      >
        <ArrowLeft className="size-4" />
        {t('My work')}
      </Link>
      <TrainingReader
        view={data}
        askName={false}
        busy={confirm.isPending}
        onConfirm={(_n, day) => confirm.mutate(day)}
      />
    </div>
  );
}

/** Opened through the personal link from the email, without signing in: a training or the accounts to review. */
export function PublicCampaign() {
  const { token } = useParams();
  const [view, setView] = useState<TrainingView | ReviewView | null>(null);
  const [failed, setFailed] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const branding = usePublicBranding();
  const load = () =>
    api<TrainingView | ReviewView>(`/api/public/campaigns/${token}`)
      .then((v) => {
        setLocale(v.locale);
        setView(v);
      })
      .catch((e) => setFailed(e instanceof ApiError && e.status === 404 ? 'This link is not valid.' : errorText(e)));
  useEffect(() => {
    void load();
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps
  const post = async (path: string, body: object) => {
    setBusy(true);
    setError('');
    try {
      await api(`/api/public/campaigns/${token}/${path}`, { body });
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      className={cx(
        'mx-auto min-h-screen px-4 py-8 sm:py-12',
        view?.kind === 'access_review' ? 'max-w-5xl' : 'max-w-3xl',
      )}
    >
      <div className="mb-6 flex items-center gap-2.5">
        <Logo branding={branding} />
        <span className="text-sm font-semibold">{view?.orgName || productName(branding)}</span>
      </div>
      {failed ? (
        <div className="card p-8 text-center text-sm text-zinc-600">{t(failed)}</div>
      ) : !view ? (
        <Spinner />
      ) : view.kind === 'training' ? (
        <div>
          <TrainingReader
            view={view}
            askName
            busy={busy}
            error={error}
            onConfirm={(name, day) => post('complete', { confirm: true, name, completedOn: day })}
          />
        </div>
      ) : (
        <>
          <h1 className="mb-1 text-xl font-semibold tracking-tight">{view.title}</h1>
          <p className="mb-5 text-sm text-zinc-500 dark:text-zinc-400">
            {view.systems.map((s) => s.title).join(', ')} ·{' '}
            {t(
              'Decide for each access whether it stays, is removed or is changed. Each decision is sealed with your name.',
            )}
          </p>
          {error && <p className="mb-3 text-sm text-red-600 dark:text-red-400">{error}</p>}
          <Reviewing
            view={view}
            askName
            busy={busy}
            submit={(d, name) => post('decide', { name, decisions: d })}
            keepAll={(name) => post('decide', { name, keepRemaining: true })}
          />
        </>
      )}
    </div>
  );
}

// ----- on records -----

/** On a training or an asset: its campaigns, and a button to start one. */
export function RecordCampaignsCard({ rec: given }: { rec: Rec }) {
  const rec = recOf<{
    access_review: string;
    next_access_review: string;
    last_access_review: string;
    access_removals_open: number;
  }>(given);
  const { me } = useApp();
  const [starting, setStarting] = useState(false);
  const review = rec.module === 'assets';
  const kind: Kind = review ? 'access_review' : 'training';
  const { data } = useQuery({
    queryKey: ['campaigns', 'record', rec.id],
    queryFn: () => api<CampaignBrief[]>(`/api/campaigns?kind=${kind}&recordId=${rec.id}`),
    enabled: mayRead(me, kind),
  });
  const manage = mayManage(me, kind) && rec.status !== 'retired';
  const shown = useMemo(() => (data ?? []).slice(0, 6), [data]);
  if (!data || (review && !data.length && !rec.data.access_review)) return null;
  return (
    <Card
      pad={false}
      title={review ? t('Access reviews') : t('Campaigns')}
      actions={
        manage && (
          <Button
            size="sm"
            icon={<Plus className="size-3.5" />}
            aria-label={review ? t('Start a review') : t('Assign')}
            title={review ? t('Start a review') : t('Assign')}
            onClick={() => setStarting(true)}
          />
        )
      }
    >
      {review && rec.data.access_review && rec.data.access_review !== 'none' && (
        <p
          className={cx(
            'border-b px-5 py-2 text-xs',
            rec.data.next_access_review && rec.data.next_access_review < days(0)
              ? 'text-red-600 dark:text-red-400'
              : 'text-zinc-500 dark:text-zinc-400',
          )}
        >
          {t('Last review')}: {fmtDate(rec.data.last_access_review) || '—'} · {t('Next review')}:{' '}
          {fmtDate(rec.data.next_access_review) || '—'}
          {rec.data.access_removals_open ? ` · ${rec.data.access_removals_open} ${t('removals open')}` : ''}
        </p>
      )}
      {shown.length === 0 ? (
        <p className="px-5 py-3 text-sm text-zinc-500 dark:text-zinc-400">
          {review ? t('No access review yet.') : t('Not assigned yet.')}
        </p>
      ) : (
        <CampaignRows items={shown} compact />
      )}
      {data.length > shown.length && (
        <Link
          to={listPath(review ? 'access_review' : 'training')}
          className="block border-t px-5 py-2 text-xs text-brand-600 hover:underline dark:text-brand-400"
        >
          {t('Show all')} ({data.length})
        </Link>
      )}
      {starting &&
        (review ? (
          <StartReviewModal asset={rec} onClose={() => setStarting(false)} />
        ) : (
          <StartTrainingModal training={rec} onClose={() => setStarting(false)} />
        ))}
    </Card>
  );
}

type RecordLine = {
  id: string;
  trainingId: string;
  ref: string;
  title: string;
  campaign: string;
  status: string;
  mandatory: boolean;
  due: string | null;
  completedOn: string | null;
  score: number | null;
  source: string | null;
  sealed: boolean;
  validUntil: string | null;
  open: boolean;
};

/** On the profile: what the person completed, until when it is valid, and what is open. */
export function MyTrainingRecord() {
  const { data } = useQuery({ queryKey: ['my-trainings'], queryFn: () => api<RecordLine[]>('/api/me/trainings') });
  if (!data || !data.length) return null;
  const latest = new Map<string, RecordLine>();
  for (const r of data) if (!latest.has(r.trainingId)) latest.set(r.trainingId, r);
  return (
    <Card pad={false} title={t('My training record')} className="lg:col-span-2">
      <ul className="divide-y">
        {[...latest.values()].map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5 text-sm">
            <span className="w-20 shrink-0 font-mono text-xs text-zinc-500 dark:text-zinc-400">{r.ref}</span>
            <span className="min-w-0 flex-1 truncate">
              {r.title}
              {r.mandatory && (
                <span className="ml-2">
                  <Badge color="purple">{t('Mandatory')}</Badge>
                </span>
              )}
            </span>
            {r.completedOn ? (
              <span className="text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
                {t('Completed')} {fmtDate(r.completedOn)}
                {r.validUntil ? ` · ${t('valid until')} ${fmtDate(r.validUntil)}` : ''}
              </span>
            ) : r.due ? (
              <span className="text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
                {t('Due')} {fmtDate(r.due)}
              </span>
            ) : null}
            {r.open ? (
              <Link to={`/training-campaigns/mine/${r.id}`}>
                <Button size="sm" variant="primary">
                  {t('Open')}
                </Button>
              </Link>
            ) : (
              <ItemStatus i={r} />
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
