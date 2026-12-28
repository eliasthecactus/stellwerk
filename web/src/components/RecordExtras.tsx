import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, CircleAlert, FileText, Info, Plus, Send, Sparkles } from 'lucide-react';
import { api, recOf, type Label, type Rec } from '../api';
import { L, t, fmtDate } from '../i18n';
import { can, useApp } from '../app-context';
import { Badge, Button, Card, FormRow, Markdown, Modal, cx, useToast } from './ui';
import { CampaignList, StartCampaignModal } from './AcknowledgementCampaigns';
import type { Campaign } from '../pages/Acknowledgements';
import { useIntegrations, type Integrations } from './AiAssist';
import type { ControlEvidence, MappedRequirement, PolicyVersionBrief } from '../../../server/src/shared';

export type Finding = { code: string; severity: 'high' | 'medium' | 'low'; message: Label };
export const SEVERITY: Record<string, { label: string; color: string; icon: typeof Info; tone: string }> = {
  high: { label: 'Serious', color: 'red', icon: CircleAlert, tone: 'text-red-600 dark:text-red-400' },
  medium: { label: 'Medium', color: 'amber', icon: AlertTriangle, tone: 'text-amber-600 dark:text-amber-400' },
  low: { label: 'Minor', color: 'gray', icon: Info, tone: 'text-zinc-400' },
};
export const ASSURANCE: Record<string, [string, string]> = {
  proven: ['Proven', 'green'],
  stale: ['Evidence expired', 'amber'],
  failed: ['Test failed', 'red'],
  missing: ['No evidence', 'gray'],
  not_required: ['Not required', 'slate'],
};

/** What the built-in checks find in this record, and on request what the AI adds. */
export function GapsCard({ rec }: { rec: Rec }) {
  const toast = useToast();
  const integrations = useQuery({
    queryKey: ['integrations'],
    queryFn: () => api<Integrations>('/api/integrations'),
    staleTime: 60_000,
  });
  const { data } = useQuery({
    queryKey: ['record', 'check', rec.id, rec.updated_at],
    queryFn: () => api<Finding[]>(`/api/records/${rec.module}/${rec.id}/check`),
  });
  const review = useMutation({
    mutationFn: () => api<{ text: string }>('/api/ai/review', { body: { module: rec.module, id: rec.id } }),
    onError: toast.error,
  });
  if (!data) return null;
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          {t('What is missing')}
          {data.length > 0 && <Badge color={SEVERITY[data[0].severity].color}>{data.length}</Badge>}
        </span>
      }
      pad={false}
      actions={
        integrations.data?.ai.context && (
          <Button
            size="sm"
            variant="ghost"
            icon={<Sparkles className="size-3.5" />}
            loading={review.isPending}
            onClick={() => review.mutate()}
          >
            {t('AI review')}
          </Button>
        )
      }
    >
      {data.length === 0 ? (
        <p className="flex items-center gap-2 p-5 text-sm text-zinc-500 dark:text-zinc-400">
          <CheckCircle2 className="size-4 text-emerald-500" />
          {t('The checks found nothing.')}
        </p>
      ) : (
        <ul className="divide-y">
          {data.map((f) => {
            const s = SEVERITY[f.severity];
            return (
              <li key={f.code} className="flex items-start gap-2.5 px-5 py-2.5 text-sm" title={t(s.label)}>
                <s.icon className={cx('mt-0.5 size-4 shrink-0', s.tone)} aria-label={t(s.label)} />
                <span>{L(f.message)}</span>
              </li>
            );
          })}
        </ul>
      )}
      {review.data && (
        <div className="border-t bg-brand-50/50 px-5 py-4 dark:bg-brand-500/5">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-brand-700 dark:text-brand-300">
            <Sparkles className="size-3.5" />
            {t('AI review')}
          </div>
          <Markdown text={review.data.text} />
        </div>
      )}
    </Card>
  );
}

/** A document that proves the test: one already referenced on the control, or a d.3 id or link typed in the dialog. */
export type EvidenceDocument = {
  source: string;
  kind: string;
  external_id: string;
  title: string;
  url: string;
  meta: Record<string, string>;
};

/** The day a document was last changed, if it is a day that has passed. The evidence then counts from that day. */
const changedOn = (doc?: EvidenceDocument) => {
  const day = doc?.meta.modified?.slice(0, 10);
  return day && /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= new Date().toISOString().slice(0, 10) ? day : '';
};

export function EvidenceModal({
  control: given,
  doc,
  onClose,
}: {
  control: Rec;
  doc?: EvidenceDocument;
  onClose: () => void;
}) {
  const control = recOf<{ test_procedure: string }>(given);
  const qc = useQueryClient();
  const toast = useToast();
  const integrations = useIntegrations();
  const [d, setD] = useState({
    result: 'pass',
    method: doc ? 'report' : 'test',
    collected_on: changedOn(doc) || new Date().toISOString().slice(0, 10),
    valid_until: '',
    description: '',
  });
  const [lookup, setLookup] = useState('');
  const reference = doc
    ? { source: doc.source, kind: doc.kind, lookup: doc.url || doc.external_id }
    : lookup.trim()
      ? { source: 'd3', kind: 'document', lookup: lookup.trim() }
      : undefined;
  const save = useMutation({
    mutationFn: () =>
      api(`/api/controls/${control.id}/evidence`, {
        body: { ...d, valid_until: d.valid_until || undefined, reference },
      }),
    onSuccess: () => {
      void qc.invalidateQueries();
      toast.ok(t('Evidence recorded'));
      onClose();
    },
    onError: toast.error,
  });
  const set = (p: Partial<typeof d>) => setD({ ...d, ...p });
  const d3 = !doc && !!integrations?.d3.enabled;
  return (
    <Modal
      title={`${t('Record test result')}: ${control.ref}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            {t('Save')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {control.data.test_procedure && (
          <p className="rounded-lg bg-zinc-50 p-3 text-sm whitespace-pre-wrap dark:bg-zinc-950/40">
            <span className="label">{t('Test procedure')}</span>
            {control.data.test_procedure}
          </p>
        )}
        {doc && (
          <p className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
            <FileText className="size-4 shrink-0 text-zinc-400" />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{doc.title}</span>
              <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
                {[
                  doc.meta.version && `${t('Version')} ${doc.meta.version}`,
                  changedOn(doc) && `${t('changed on')} ${fmtDate(changedOn(doc))}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormRow label={t('Result')} required>
            <select className="input" value={d.result} onChange={(e) => set({ result: e.target.value })}>
              <option value="pass">{t('Passed')}</option>
              <option value="partial">{t('Passed with remarks')}</option>
              <option value="fail">{t('Failed')}</option>
            </select>
          </FormRow>
          <FormRow label={t('Method')}>
            <select className="input" value={d.method} onChange={(e) => set({ method: e.target.value })}>
              {[
                ['test', 'Test'],
                ['inspection', 'Inspection'],
                ['sample', 'Sample'],
                ['report', 'Report'],
                ['interview', 'Interview'],
                ['automated', 'Automated check'],
              ].map(([v, l]) => (
                <option key={v} value={v}>
                  {t(l)}
                </option>
              ))}
            </select>
          </FormRow>
          <FormRow
            label={t('Tested on')}
            hint={doc ? t('Taken from the day the document was last changed.') : undefined}
          >
            <input
              type="date"
              className="input"
              value={d.collected_on}
              onChange={(e) => set({ collected_on: e.target.value })}
            />
          </FormRow>
          <FormRow
            label={t('Valid until')}
            hint={t('Left empty, the date follows from the test frequency of the control.')}
          >
            <input
              type="date"
              className="input"
              value={d.valid_until}
              onChange={(e) => set({ valid_until: e.target.value })}
            />
          </FormRow>
        </div>
        <FormRow label={t('What was checked and found')}>
          <textarea
            className="input"
            rows={4}
            value={d.description}
            onChange={(e) => set({ description: e.target.value })}
            autoFocus
          />
        </FormRow>
        {d3 && (
          <FormRow
            label={t('d.3 document')}
            hint={t('Optional: the document that proves the test. It is referenced on the evidence.')}
          >
            <input
              className="input"
              placeholder={t('Document ID or link')}
              value={lookup}
              onChange={(e) => setLookup(e.target.value)}
            />
          </FormRow>
        )}
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          {t(
            d3 || doc
              ? 'Files can be attached to the evidence record afterwards.'
              : 'Files and d.3 documents can be attached to the evidence record afterwards.',
          )}
        </p>
      </div>
    </Modal>
  );
}

/** Evidence, next test and the framework requirements a control covers. */
export function ControlAssuranceCard({ rec: given }: { rec: Rec }) {
  const rec = recOf<{ assurance: string; last_tested: string; next_test: string }>(given);
  const [recording, setRecording] = useState(false);
  const { data } = useQuery({
    queryKey: ['record', 'evidence', rec.id, rec.updated_at],
    queryFn: () => api<ControlEvidence>(`/api/controls/${rec.id}/evidence`),
  });
  const [label, color] = ASSURANCE[rec.data.assurance ?? 'missing'] ?? ASSURANCE.missing;
  const today = new Date().toISOString().slice(0, 10);
  const byFramework = new Map<string, MappedRequirement[]>();
  for (const r of data?.requirements ?? []) byFramework.set(r.framework, [...(byFramework.get(r.framework) ?? []), r]);
  return (
    <>
      <Card
        title={t('Evidence')}
        pad={false}
        actions={
          data?.can.record &&
          rec.data.assurance !== 'not_required' && (
            <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => setRecording(true)}>
              {t('Record test result')}
            </Button>
          )
        }
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm">
          <Badge color={color}>{t(label)}</Badge>
          {rec.data.last_tested && (
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              {t('Last tested')} {fmtDate(rec.data.last_tested)}
            </span>
          )}
          {rec.data.next_test && (
            <span
              className={cx(
                'text-xs',
                rec.data.next_test < today
                  ? 'font-medium text-red-600 dark:text-red-400'
                  : 'text-zinc-500 dark:text-zinc-400',
              )}
            >
              {t('Next test')} {fmtDate(rec.data.next_test)}
            </span>
          )}
        </div>
        {data && data.evidence.length > 0 && (
          <ul className="divide-y border-t">
            {data.evidence.slice(0, 8).map((e) => (
              <li key={e.id}>
                <Link
                  to={`/m/evidence/${e.id}`}
                  className="flex items-center gap-2 px-5 py-2.5 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{e.data.description || e.title}</span>
                    <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                      {e.ref} · {fmtDate(e.data.collected_on)}
                      {e.data.valid_until ? ` · ${t('valid until')} ${fmtDate(e.data.valid_until)}` : ''}
                    </span>
                  </span>
                  <Badge
                    color={
                      e.status !== 'valid'
                        ? 'gray'
                        : e.data.result === 'pass'
                          ? 'green'
                          : e.data.result === 'fail'
                            ? 'red'
                            : 'amber'
                    }
                  >
                    {t(
                      e.status === 'expired'
                        ? 'Expired'
                        : e.status === 'withdrawn'
                          ? 'Withdrawn'
                          : e.data.result === 'pass'
                            ? 'Passed'
                            : e.data.result === 'fail'
                              ? 'Failed'
                              : 'Passed with remarks',
                    )}
                  </Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {byFramework.size > 0 && (
        <Card title={t('Covers requirements')} pad={false}>
          <ul className="divide-y">
            {[...byFramework.entries()].map(([name, reqs]) => (
              <li key={name} className="px-5 py-2.5 text-sm">
                <Link
                  to={`/frameworks/${reqs[0].framework_key}`}
                  className="text-xs font-medium text-zinc-500 hover:text-brand-600 dark:hover:text-brand-400 dark:text-zinc-400"
                >
                  {name}
                </Link>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {reqs.map((r) => (
                    <span
                      key={r.id}
                      title={L(r.title)}
                      className="rounded-md bg-zinc-100 px-1.5 py-0.5 font-mono text-xs dark:bg-zinc-800"
                    >
                      {r.code}
                    </span>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {recording && <EvidenceModal control={rec} onClose={() => setRecording(false)} />}
    </>
  );
}

/** Who has been asked to confirm a policy, and how far they are. The versions are on the document control card. */
export function PolicyAcknowledgementCard({ rec }: { rec: Rec }) {
  const { me } = useApp();
  const [starting, setStarting] = useState(false);
  const sees = can(me, 'acknowledgements.read') || can(me, 'acknowledgements.manage');
  const { data } = useQuery({
    queryKey: ['policy-versions', rec.id, rec.updated_at],
    queryFn: () =>
      api<{ versions: PolicyVersionBrief[]; campaigns: Campaign[]; can: { request: boolean } }>(
        `/api/policies/${rec.id}/versions`,
      ),
  });
  if (!data) return null;
  return (
    <>
      {(sees || data.can.request) && (
        <Card
          title={t('Acknowledgements')}
          pad={false}
          actions={
            data.can.request && (
              <Button size="sm" variant="ghost" icon={<Send className="size-3.5" />} onClick={() => setStarting(true)}>
                {t('Request acknowledgement')}
              </Button>
            )
          }
        >
          {data.campaigns.length === 0 ? (
            <p className="p-5 text-sm text-zinc-500 dark:text-zinc-400">
              {data.versions.some((v) => v.state === 'current')
                ? t('Nobody has been asked to confirm this policy yet.')
                : t('A policy can be sent for acknowledgement once a version is in force.')}
            </p>
          ) : (
            <CampaignList items={data.campaigns} />
          )}
        </Card>
      )}
      {starting && <StartCampaignModal policy={rec} onClose={() => setStarting(false)} />}
    </>
  );
}
