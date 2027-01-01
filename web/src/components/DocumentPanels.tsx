import { today } from '../day';
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, CheckCheck, FilePen, GitCompare, Printer, RotateCcw, Send, ShieldCheck, Undo2 } from 'lucide-react';
import { api, type Rec } from '../api';
import { useModule } from '../app-context';
import { documentText } from '../documentText';
import { t, fmtDate, fmtDateTime } from '../i18n';
import { Badge, Button, Card, FormRow, Markdown, Modal, Toggle, cx, useToast } from './ui';
import { StartCampaignModal, type CampaignPrefill } from './AcknowledgementCampaigns';
import { PrintDocument, type PrintedDocument } from './PrintDocument';

type VersionView = {
  id: string;
  version: string;
  title: string;
  state: 'current' | 'superseded' | 'withdrawn';
  major: boolean;
  change_note: string;
  approved_by: string | null;
  created_at: string;
  effective_from: string | null;
  /** Where the text came from. For a version taken from d.3: the document and its version there. */
  source: Record<string, unknown> & { document?: string; d3_version?: string };
  attachment_id: string | null;
  intact: boolean;
  campaigns: number;
};
type Review = {
  id: string;
  status: string;
  comment: string | null;
  assignee: string | null;
  group_name: string | null;
  decided_by_name: string | null;
  decided_at: string | null;
  created_at: string;
};
type DocDecision = {
  id: string;
  kind: string;
  reason: string;
  decided_by_name: string;
  decided_at: string;
  sealValid: boolean;
  statement: Record<string, unknown>;
};
export type DocumentState = {
  status: string;
  current: VersionView | null;
  versions: VersionView[];
  working: { version: string | null; changed: boolean };
  suggest: { minor: string; major: string };
  reviews: Review[];
  decisions: DocDecision[];
  source: { id: string; title: string; version: string | null; state: string | null; gone: boolean } | null;
  can: {
    submit: boolean;
    withdraw: boolean;
    approve: boolean;
    revise: boolean;
    discard: boolean;
    retire: boolean;
    confirm: boolean;
  };
  blocked: 'permission' | 'approvers' | 'four_eyes' | 'approved_already' | null;
  /** Only when all approvers of the document type must approve. */
  approval: {
    parties: { kind: 'user' | 'group'; name: string; by: string | null; at: string | null }[];
    last: boolean;
    terms: { version: string; changeNote: string; major: boolean; effectiveFrom: string } | null;
  } | null;
  offerCampaign?: CampaignPrefill | null;
  published?: string | null;
};
type FullVersion = {
  id: string;
  version: string;
  title: string;
  summary: string;
  content: string;
  data: Record<string, unknown>;
  created_at: string;
  change_note: string;
  approved_by: string | null;
};

const STATE: Record<VersionView['state'], [string, string]> = {
  current: ['in force', 'green'],
  superseded: ['superseded', 'gray'],
  withdrawn: ['withdrawn', 'slate'],
};
const REVIEW: Record<string, [string, string]> = {
  pending: ['open', 'amber'],
  approved: ['accepted', 'green'],
  rejected: ['changes requested', 'red'],
  cancelled: ['no longer needed', 'gray'],
};

/** What the page of the record shows, as a document: the version in force, or the draft of the next one. */
function workingCopy(rec: Rec, versionField: string, state: DocumentState): PrintedDocument {
  const version = state.status === 'retired' ? state.versions[0] : state.status === 'approved' ? state.current : null;
  return {
    title: rec.title,
    version: version?.version ?? String(rec.data[versionField] ?? ''),
    state: state.status === 'review' ? 'review' : version ? version.state : 'draft',
    approvedBy: version?.approved_by ?? null,
    effectiveFrom: version ? (version.effective_from ?? version.created_at) : null,
    changeNote: version?.change_note,
    data: rec.data,
  };
}

/** The lifecycle of a controlled document: what is in force, what is being worked on, and the actions for both. */
export function DocumentControlCard({ rec }: { rec: Rec }) {
  const mod = useModule(rec.module);
  const qc = useQueryClient();
  const toast = useToast();
  const base = `/api/records/${rec.module}/${rec.id}/document`;
  const { data } = useQuery({
    queryKey: ['document', rec.id, rec.updated_at],
    queryFn: () => api<DocumentState>(base),
  });
  const [dialog, setDialog] = useState<null | 'submit' | 'approve' | 'discard' | 'retire' | 'confirm'>(null);
  const [showing, setShowing] = useState<VersionView | null>(null);
  const [offer, setOffer] = useState<CampaignPrefill | null>(null);
  const [asking, setAsking] = useState(false);
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['record'] });
    void qc.invalidateQueries({ queryKey: ['document'] });
    void qc.invalidateQueries({ queryKey: ['policy-versions'] });
    void qc.invalidateQueries({ queryKey: ['records'] });
    void qc.invalidateQueries({ queryKey: ['checks'] });
  };
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: object }) =>
      api<DocumentState>(`${base}/${path}`, { body: body ?? {} }),
    onSuccess: (s, v) => {
      done();
      setDialog(null);
      toast.ok(
        t(
          v.path === 'approve' && !s.published
            ? 'Approved. Waiting for the other approvers.'
            : ((
                {
                  submit: 'Submitted for review',
                  withdraw: 'Back to draft',
                  approve: 'Version published',
                  revise: 'Revision started',
                  discard: 'Revision discarded',
                  retire: 'Document retired',
                  confirm: 'Confirmed without change',
                } as Record<string, string>
              )[v.path] ?? 'Saved'),
        ),
      );
      if (v.path === 'approve' && s.offerCampaign) setOffer(s.offerCampaign);
    },
    onError: toast.error,
  });
  if (!data) return null;
  const cur = data.current;
  const open = data.reviews.filter((r) => r.status === 'pending');
  const lastConfirm = data.decisions.find((d) => d.kind === 'document.confirmed');
  return (
    <Card title={t('Document control')} pad={false}>
      <div className="space-y-3 p-5 text-sm">
        <p
          className={cx(
            'rounded-lg px-3 py-2',
            cur
              ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-300'
              : 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
          )}
        >
          {data.status === 'retired'
            ? t('Retired. No version is in force.')
            : cur
              ? `${t('Version')} ${cur.version} ${t('is in force since')} ${fmtDate(cur.effective_from ?? cur.created_at)}.`
              : t('Not published yet.')}
          {data.status === 'draft' && cur && ` ${t('You are editing a draft of')} ${data.working.version ?? '—'}.`}
          {data.status === 'review' && ` ${t('Version')} ${data.working.version ?? '—'} ${t('is in review.')}`}
        </p>
        {lastConfirm && data.status === 'approved' && (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {t('Confirmed without change')} {fmtDate(lastConfirm.decided_at)} · {lastConfirm.decided_by_name}
          </p>
        )}
        {open.length > 0 && (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {t('Waiting for')} {open.map((r) => r.assignee ?? r.group_name).join(', ')}
          </p>
        )}
        {data.status === 'review' && !data.can.approve && data.blocked && (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {t(
              data.blocked === 'four_eyes'
                ? 'Somebody other than the last author approves this version.'
                : data.blocked === 'approvers'
                  ? 'Only the approvers set for this document type approve it.'
                  : data.blocked === 'approved_already'
                    ? 'You approved it. It is published when all approvers have approved it.'
                    : 'Waiting for somebody who may approve it.',
            )}
          </p>
        )}
        {data.approval && (
          <div>
            <div className="label mb-1">{t('Approval by all of')}</div>
            <ul className="space-y-1 text-xs">
              {data.approval.parties.map((p, i) => (
                <li key={i} className="flex flex-wrap items-center gap-1.5">
                  <Badge color={p.by ? 'green' : 'amber'}>{t(p.by ? 'approved' : 'open')}</Badge>
                  <span>
                    {p.name}
                    {p.kind === 'group' ? ` (${t('group')})` : ''}
                  </span>
                  {p.by && (
                    <span className="text-zinc-500 dark:text-zinc-400">
                      {p.kind === 'group' ? `${p.by} · ` : ''}
                      {fmtDateTime(p.at!)}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {data.can.submit && (
            <Button
              size="sm"
              variant="primary"
              icon={<Send className="size-3.5" />}
              onClick={() => setDialog('submit')}
            >
              {t('Submit for review')}
            </Button>
          )}
          {data.can.approve && (
            <Button
              size="sm"
              variant="primary"
              icon={<ShieldCheck className="size-3.5" />}
              onClick={() => setDialog('approve')}
            >
              {t(data.approval && !data.approval.last ? 'Approve' : 'Approve and publish')}
            </Button>
          )}
          {data.can.withdraw && (
            <Button
              size="sm"
              icon={<Undo2 className="size-3.5" />}
              loading={act.isPending}
              onClick={() => act.mutate({ path: 'withdraw' })}
            >
              {t('Back to draft')}
            </Button>
          )}
          {data.can.revise && (
            <Button
              size="sm"
              icon={<FilePen className="size-3.5" />}
              loading={act.isPending}
              onClick={() => act.mutate({ path: 'revise' })}
            >
              {t('Start revision')}
            </Button>
          )}
          {data.can.discard && (
            <Button
              size="sm"
              variant="ghost"
              icon={<Undo2 className="size-3.5" />}
              loading={act.isPending}
              onClick={() => setDialog('discard')}
            >
              {t('Discard revision')}
            </Button>
          )}
          {data.can.confirm && (
            <Button size="sm" icon={<CheckCheck className="size-3.5" />} onClick={() => setDialog('confirm')}>
              {t('Confirm without change')}
            </Button>
          )}
          {data.can.retire && (
            <Button
              size="sm"
              variant="ghost"
              icon={<Archive className="size-3.5" />}
              onClick={() => setDialog('retire')}
            >
              {t('Retire')}
            </Button>
          )}
        </div>
        {data.reviews.length > 0 && (
          <div>
            <div className="label mb-1">{t('Reviews')}</div>
            <ul className="space-y-1">
              {data.reviews.slice(0, 6).map((r) => (
                <li key={r.id} className="text-xs">
                  <Badge color={REVIEW[r.status]?.[1] ?? 'gray'}>{t(REVIEW[r.status]?.[0] ?? r.status)}</Badge>{' '}
                  <span className="text-zinc-600 dark:text-zinc-400">
                    {r.decided_by_name ?? r.assignee ?? r.group_name}
                    {r.decided_at ? ` · ${fmtDateTime(r.decided_at)}` : ''}
                  </span>
                  {r.comment && (
                    <p className="mt-0.5 whitespace-pre-wrap text-zinc-600 dark:text-zinc-400">{r.comment}</p>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {data.versions.length > 0 && (
        <ul className="divide-y border-t">
          {data.versions.map((v) => (
            <li key={v.id}>
              <button
                className="flex w-full items-start gap-2 px-5 py-2.5 text-left text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                onClick={() => setShowing(v)}
              >
                <span className="w-12 shrink-0 font-medium">{v.version || '—'}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
                    {fmtDate(v.effective_from ?? v.created_at)}
                    {v.approved_by ? ` · ${v.approved_by}` : ''}
                    {v.major ? '' : ` · ${t('minor')}`}
                  </span>
                  {v.change_note && (
                    <span className="block truncate text-xs text-zinc-600 dark:text-zinc-400">{v.change_note}</span>
                  )}
                </span>
                {!v.intact && <Badge color="red">{t('Seal broken')}</Badge>}
                <Badge color={STATE[v.state][1]}>{t(STATE[v.state][0])}</Badge>
              </button>
            </li>
          ))}
        </ul>
      )}
      {dialog === 'submit' && (
        <SubmitModal
          rec={rec}
          busy={act.isPending}
          onClose={() => setDialog(null)}
          onSubmit={(note) => act.mutate({ path: 'submit', body: { note } })}
        />
      )}
      {dialog === 'approve' && (
        <ApproveModal
          rec={rec}
          state={data}
          busy={act.isPending}
          onClose={() => setDialog(null)}
          onSubmit={(body) => act.mutate({ path: 'approve', body })}
        />
      )}
      {dialog === 'retire' && (
        <ReasonModal
          title={`${t('Retire')}: ${rec.ref}`}
          text={t(
            'The version in force is withdrawn and running acknowledgement campaigns are closed. The document and its versions stay readable.',
          )}
          action={t('Retire')}
          busy={act.isPending}
          onClose={() => setDialog(null)}
          onSubmit={(reason) => act.mutate({ path: 'retire', body: { reason } })}
        />
      )}
      {dialog === 'discard' && (
        <Modal
          title={`${t('Discard revision')}: ${rec.ref}`}
          onClose={() => setDialog(null)}
          footer={
            <>
              <Button onClick={() => setDialog(null)}>{t('Cancel')}</Button>
              <Button variant="primary" loading={act.isPending} onClick={() => act.mutate({ path: 'discard' })}>
                {t('Discard revision')}
              </Button>
            </>
          }
        >
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {t(
              'The changes of the draft are dropped and the document is approved again, with the text of the version in force. The history keeps what was changed.',
            )}
          </p>
        </Modal>
      )}
      {dialog === 'confirm' && (
        <ConfirmModal
          rec={rec}
          busy={act.isPending}
          onClose={() => setDialog(null)}
          onSubmit={(body) => act.mutate({ path: 'confirm', body })}
        />
      )}
      {showing && (
        <VersionModal rec={rec} version={showing} versions={data.versions} onClose={() => setShowing(null)} />
      )}
      {!showing && mod?.controlled && (
        <PrintDocument rec={rec} mod={mod} doc={workingCopy(rec, mod.controlled.versionField, data)} />
      )}
      {offer && !asking && (
        <Modal
          title={t('Ask for acknowledgement again?')}
          onClose={() => setOffer(null)}
          footer={
            <>
              <Button onClick={() => setOffer(null)}>{t('Not now')}</Button>
              <Button variant="primary" onClick={() => setAsking(true)}>
                {t('Prepare request')}
              </Button>
            </>
          }
        >
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {t(
              'This is a major version. The people asked for the previous version can be asked again, with the change note as message.',
            )}
          </p>
        </Modal>
      )}
      {offer && asking && (
        <StartCampaignModal
          policy={rec}
          initial={offer}
          onClose={() => {
            setOffer(null);
            setAsking(false);
          }}
        />
      )}
    </Card>
  );
}

function SubmitModal({
  rec,
  busy,
  onClose,
  onSubmit,
}: {
  rec: Rec;
  busy: boolean;
  onClose: () => void;
  onSubmit: (note: string) => void;
}) {
  const [note, setNote] = useState('');
  return (
    <Modal
      title={`${t('Submit for review')}: ${rec.ref}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => onSubmit(note)}>
            {t('Submit')}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="text-zinc-600 dark:text-zinc-400">
          {t(
            'The content is locked while the document is in review. The reviewers set for its type get a review in "My work".',
          )}
        </p>
        <FormRow label={t('What changed')}>
          <textarea className="input" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </FormRow>
      </div>
    </Modal>
  );
}

function ApproveModal({
  rec,
  state,
  busy,
  onClose,
  onSubmit,
}: {
  rec: Rec;
  state: DocumentState;
  busy: boolean;
  onClose: () => void;
  onSubmit: (body: object) => void;
}) {
  const taken = new Set(state.versions.map((v) => v.version));
  const own = state.working.version && !taken.has(state.working.version) ? state.working.version : null;
  // With all approvers, the first sets number, note and date; the others confirm them.
  const terms = state.approval?.terms ?? null;
  const last = !state.approval || state.approval.last;
  const [version, setVersion] = useState(
    terms?.version ?? own ?? (state.current ? state.suggest.minor : (state.working.version ?? '1.0')),
  );
  const [major, setMajor] = useState(terms?.major ?? true);
  const [note, setNote] = useState(terms?.changeNote ?? '');
  const [from, setFrom] = useState(terms?.effectiveFrom ?? today());
  const [override, setOverride] = useState('');
  const action = t(last ? 'Approve and publish' : 'Approve');
  return (
    <Modal
      title={`${action}: ${rec.ref}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!version.trim()}
            onClick={() =>
              onSubmit(
                terms
                  ? { version, ...(override.trim() ? { override } : {}) }
                  : { version, major, changeNote: note, effectiveFrom: from, ...(override.trim() ? { override } : {}) },
              )
            }
          >
            {action}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="text-zinc-600 dark:text-zinc-400">
          {t(
            last
              ? 'You approve this text in your name. It is published as a new version that cannot change; the decision is sealed. The version in force until now is superseded.'
              : 'You approve this text in your name; the decision is sealed. It is published when all approvers have approved it.',
          )}
        </p>
        {terms && (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {t(
              'Number, note and date were set by the first approver. To change them, send the document back to draft.',
            )}
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <FormRow
            label={t('Version')}
            required
            hint={
              state.current && !terms ? `${t('Suggested')}: ${state.suggest.minor} / ${state.suggest.major}` : undefined
            }
          >
            <input className="input" value={version} disabled={!!terms} onChange={(e) => setVersion(e.target.value)} />
          </FormRow>
          <FormRow label={t('In force from')}>
            <input
              type="date"
              className="input"
              max={today()}
              value={from}
              disabled={!!terms}
              onChange={(e) => setFrom(e.target.value)}
            />
          </FormRow>
        </div>
        {taken.has(version.trim()) && <p className="text-xs text-red-600">{t('This number was published already.')}</p>}
        <Toggle
          checked={major}
          onChange={(v) => !terms && setMajor(v)}
          label={t('Major change: people confirm it again')}
        />
        <FormRow label={t('Change note')}>
          <textarea
            className="input"
            rows={3}
            value={note}
            disabled={!!terms}
            onChange={(e) => setNote(e.target.value)}
          />
        </FormRow>
        {state.source && last && (
          <FormRow
            label={t('If d.3 does not match')}
            hint={t(
              'd.3 is read again now. If the source document has another version or is not released, approval is refused unless you give a reason here.',
            )}
          >
            <textarea className="input" rows={2} value={override} onChange={(e) => setOverride(e.target.value)} />
          </FormRow>
        )}
      </div>
    </Modal>
  );
}

function ReasonModal({
  title,
  text,
  action,
  busy,
  onClose,
  onSubmit,
}: {
  title: string;
  text: string;
  action: string;
  busy: boolean;
  onClose: () => void;
  onSubmit: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button variant="primary" loading={busy} disabled={reason.trim().length < 5} onClick={() => onSubmit(reason)}>
            {action}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="text-zinc-600 dark:text-zinc-400">{text}</p>
        <FormRow label={t('Reason')} required>
          <textarea className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </FormRow>
      </div>
    </Modal>
  );
}

function ConfirmModal({
  rec,
  busy,
  onClose,
  onSubmit,
}: {
  rec: Rec;
  busy: boolean;
  onClose: () => void;
  onSubmit: (body: object) => void;
}) {
  const [next, setNext] = useState(() => {
    const d = new Date(`${today()}T00:00:00Z`);
    d.setUTCFullYear(d.getUTCFullYear() + 1);
    return d.toISOString().slice(0, 10);
  });
  const [note, setNote] = useState('');
  return (
    <Modal
      title={`${t('Confirm without change')}: ${rec.ref}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => onSubmit({ nextReview: next, note })}>
            {t('Confirm')}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="text-zinc-600 dark:text-zinc-400">
          {t(
            'You confirm that the version in force still holds. No new version is made; the confirmation is sealed and the next review is set.',
          )}
        </p>
        <FormRow label={t('Next review')}>
          <input type="date" className="input" value={next} onChange={(e) => setNext(e.target.value)} />
        </FormRow>
        <FormRow label={t('Note')}>
          <textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </FormRow>
      </div>
    </Modal>
  );
}

/** One published version, as approved, and what changed against another one. */
function VersionModal({
  rec,
  version,
  versions,
  onClose,
}: {
  rec: Rec;
  version: VersionView;
  versions: VersionView[];
  onClose: () => void;
}) {
  const mod = useModule(rec.module);
  const older = versions.filter((v) => v.created_at < version.created_at);
  const [against, setAgainst] = useState<string>(older[0]?.id ?? '');
  const base = `/api/records/${rec.module}/${rec.id}/document/versions`;
  const one = useQuery({
    queryKey: ['document-version', version.id],
    queryFn: () => api<FullVersion>(`${base}/${version.id}`),
  });
  const other = useQuery({
    queryKey: ['document-version', against],
    queryFn: () => api<FullVersion>(`${base}/${against}`),
    enabled: !!against,
  });
  const [diff, setDiff] = useState(false);
  return (
    <Modal
      wide
      title={`${rec.ref} ${version.version || '—'} · ${fmtDate(version.effective_from ?? version.created_at)}`}
      onClose={onClose}
    >
      <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
        <Badge color={STATE[version.state][1]}>{t(STATE[version.state][0])}</Badge>
        {version.approved_by && (
          <span>
            {t('Approved by')} {version.approved_by}
          </span>
        )}
        {version.source.document && (
          <span>
            · d.3 {version.source.document} {version.source.d3_version ? `(${version.source.d3_version})` : ''}
          </span>
        )}
        {version.attachment_id && (
          <a
            className="text-brand-600 hover:underline dark:text-brand-400"
            href={`/api/attachments/${version.attachment_id}`}
          >
            {t('Frozen copy')}
          </a>
        )}
        <span className="ml-auto flex items-center gap-2">
          {older.length > 0 && (
            <>
              <Button
                size="sm"
                variant={diff ? 'primary' : 'ghost'}
                icon={<GitCompare className="size-3.5" />}
                onClick={() => setDiff(!diff)}
              >
                {t('Compare')}
              </Button>
              {diff && (
                <select
                  className="input w-auto py-1 text-xs"
                  value={against}
                  onChange={(e) => setAgainst(e.target.value)}
                  aria-label={t('Compare with')}
                >
                  {older.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.version}
                    </option>
                  ))}
                </select>
              )}
            </>
          )}
          <Button
            size="sm"
            variant="ghost"
            icon={<Printer className="size-3.5" />}
            disabled={!one.data}
            onClick={() => window.print()}
          >
            {t('Print')}
          </Button>
        </span>
      </div>
      {version.change_note && (
        <p className="mb-3 text-sm">
          <span className="font-medium">{t('Change note')}:</span> {version.change_note}
        </p>
      )}
      {!one.data || !mod ? null : diff && other.data ? (
        <TextDiff before={documentText(mod, other.data)} after={documentText(mod, one.data)} />
      ) : (
        <>
          <h3 className="mb-2 font-semibold">{one.data.title}</h3>
          {one.data.summary && <p className="mb-4 text-sm font-medium">{one.data.summary}</p>}
          <Markdown text={documentText(mod, { ...one.data, summary: '' })} />
        </>
      )}
      {one.data && mod && (
        <PrintDocument
          rec={rec}
          mod={mod}
          doc={{
            ...one.data,
            state: version.state,
            approvedBy: version.approved_by,
            effectiveFrom: version.effective_from ?? version.created_at,
            changeNote: version.change_note,
          }}
        />
      )}
    </Modal>
  );
}

const withoutNumber = (line: string) => line.replace(/^\d+([.)]) /, '#$1 ');
/**
 * Line by line: removed lines struck through in red, added ones in green. With `byWords` a step that only moved to
 * another number counts as the same, and is shown with its new number.
 */
export function TextDiff({ before, after, byWords }: { before: string; after: string; byWords?: boolean }) {
  const rows = useMemo(
    () => diffLines(before.split('\n'), after.split('\n'), byWords ? withoutNumber : undefined),
    [before, after, byWords],
  );
  if (!rows.some((r) => r.kind !== 'same'))
    return (
      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        <RotateCcw className="mr-1 inline size-3.5" />
        {t('The texts are the same.')}
      </p>
    );
  return (
    <pre className="max-h-[60vh] overflow-auto rounded-lg border p-3 text-xs leading-relaxed whitespace-pre-wrap">
      {rows.map((r, i) => (
        <div
          key={i}
          className={cx(
            r.kind === 'add' && 'bg-emerald-50 text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-300',
            r.kind === 'del' && 'bg-red-50 text-red-900 line-through dark:bg-red-500/10 dark:text-red-300',
          )}
        >
          {r.kind === 'add' ? '+ ' : r.kind === 'del' ? '− ' : '  '}
          {r.text || ' '}
        </div>
      ))}
    </pre>
  );
}

/** Longest common subsequence of lines. Long texts fall back to showing all lines as replaced. */
export function diffLines(
  a: string[],
  b: string[],
  sameAs: (line: string) => string = (line) => line,
): { kind: 'same' | 'add' | 'del'; text: string }[] {
  if (a.length * b.length > 4_000_000)
    return [...a.map((text) => ({ kind: 'del' as const, text })), ...b.map((text) => ({ kind: 'add' as const, text }))];
  const n = a.length,
    m = b.length;
  const ka = a.map(sameAs),
    kb = b.map(sameAs);
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i][j] = ka[i] === kb[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: { kind: 'same' | 'add' | 'del'; text: string }[] = [];
  let i = 0,
    j = 0;
  while (i < n && j < m) {
    if (ka[i] === kb[j]) {
      out.push({ kind: 'same', text: b[j] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ kind: 'del', text: a[i++] });
    else out.push({ kind: 'add', text: b[j++] });
  }
  while (i < n) out.push({ kind: 'del', text: a[i++] });
  while (j < m) out.push({ kind: 'add', text: b[j++] });
  return out;
}
