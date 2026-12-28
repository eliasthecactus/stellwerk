import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, BookMarked, ExternalLink, FileText, HardDrive, Plus, ShieldAlert, Ticket, X } from 'lucide-react';
import { api, errorText, recOf, type Rec } from '../api';
import type { ExternalItem, ExternalRef, ExternalSource } from '../../../server/src/shared';
import { L, fmtDate, t } from '../i18n';
import { can, useApp } from '../app-context';
import { Badge, Button, Card, Modal, Spinner, cx, useToast } from './ui';
import { useIntegrations, type Integrations } from './AiAssist';
import { EvidenceModal } from './RecordExtras';

export type { ExternalRef };
/** An object as a search in the other system finds it. */
type Item = ExternalItem;
/** What is sent to add a reference: an object that was found, or what to look up in the other system. */
type NewRef = Item | { source: ExternalSource; kind: string; lookup: string };

const icon = (kind: string) =>
  kind === 'document' ? FileText : kind === 'asset' ? HardDrive : kind === 'vulnerability' ? ShieldAlert : Ticket;
const SEVERITY: Record<string, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  info: 'Informational',
};
/** Tenable is offered where it says something: on vulnerabilities and on assets. */
const TENABLE_KINDS: Record<string, string[]> = { vulnerabilities: ['vulnerability', 'asset'], assets: ['asset'] };
const GONE = { d3: 'No longer in d.3', topdesk: 'No longer in TOPdesk', tenable: 'No longer in Tenable' } as const;

/** The state of a d.3 document: a short code (Be, Pr, Fr, AR) or the spelled-out name. */
function d3State(state?: string): string | undefined {
  const s = (state ?? '').trim().toLowerCase();
  if (!s) return undefined;
  if (s === 'fr' || s.startsWith('freigabe') || s.startsWith('freigegeben') || s.startsWith('release'))
    return t('Released');
  if (s === 'be' || s.startsWith('bearbeitung') || s.startsWith('processing') || s.startsWith('editing'))
    return t('Being edited');
  if (s === 'pr' || s.startsWith('prüfung') || s.startsWith('pruefung') || s.startsWith('verification'))
    return t('In review');
  if (s === 'ar' || s.startsWith('archiv')) return t('Archived');
  return state;
}
const sub = (r: Item, label: string) =>
  [
    label,
    r.meta.category,
    r.meta.type,
    r.meta.status,
    r.meta.caller,
    r.meta.filename,
    r.meta.version && `${t('Version')} ${r.meta.version}`,
    r.source === 'd3' ? d3State(r.meta.state) : undefined,
    ...(r.source === 'tenable'
      ? [
          r.meta.severity && t(SEVERITY[r.meta.severity] ?? r.meta.severity),
          r.meta.vpr && `VPR ${r.meta.vpr}`,
          r.meta.plugin && `Plugin ${r.meta.plugin}`,
          r.meta.ip,
          r.meta.os,
        ]
      : []),
  ]
    .filter(Boolean)
    .join(' · ');
/** "3", "v3" and "3.0" are the same version. Kept in step with the gap check on the server. */
const sameVersion = (a: unknown, b: unknown) => {
  const n = (v: unknown) =>
    String(v ?? '')
      .trim()
      .toLowerCase()
      .replace(/^v(ersion)?\s*/, '')
      .replace(/(\.0)+$/, '');
  return n(a) === n(b);
};

function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  // Waits for a pause in typing, so the other system is not queried on every keystroke.
  useEffect(() => {
    const timer = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return v;
}

function AddReference({
  module,
  recordId,
  integrations,
  existing,
  onClose,
}: {
  module: string;
  recordId: string;
  integrations: Integrations;
  existing: ExternalRef[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  // On a vulnerability Tenable comes first: that is where it was most likely found.
  const order =
    module === 'vulnerabilities' ? (['tenable', 'd3', 'topdesk'] as const) : (['d3', 'topdesk', 'tenable'] as const);
  const choices = order
    .filter((s) => integrations[s]?.enabled)
    .flatMap((s) =>
      integrations[s]!.kinds.filter((k) => s !== 'tenable' || TENABLE_KINDS[module]?.includes(k.key)).map((k) => ({
        source: s,
        kind: k.key,
        label: `${integrations[s]!.label}: ${L(k.label)}`,
      })),
    );
  const [choice, setChoice] = useState(0);
  const [q, setQ] = useState('');
  const [direct, setDirect] = useState('');
  const { source, kind } = choices[choice];
  const term = useDebounced(q.trim());
  const search = useQuery({
    queryKey: ['external-search', source, kind, term],
    enabled: term.length >= 2,
    retry: false,
    queryFn: () =>
      api<{ items: Item[] }>(`/api/integrations/${source}/search?kind=${kind}&q=${encodeURIComponent(term)}`),
  });
  const add = useMutation({
    mutationFn: (body: NewRef) => api(`/api/records/${module}/${recordId}/references`, { body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['record'] });
      void qc.invalidateQueries({ queryKey: ['activity'] });
      toast.ok(t('Reference added'));
      setDirect('');
    },
    onError: toast.error,
  });
  /** What the reference that is being added says under a name, where it has it. */
  const adding = (key: 'external_id' | 'lookup'): string | undefined => {
    const v: { external_id?: string; lookup?: string } | undefined = add.variables;
    return v?.[key];
  };
  const has = (i: Item) =>
    existing.some((e) => e.source === i.source && e.kind === i.kind && e.external_id === i.external_id);
  const hint =
    source === 'tenable'
      ? kind === 'asset'
        ? 'Host name or IP address'
        : 'Name, CVE or plugin ID'
      : kind === 'document'
        ? 'Full-text search in d.3'
        : kind === 'asset'
          ? 'Part of the asset name'
          : 'Ticket number, or the start of the short description';
  const directHint =
    source === 'tenable'
      ? kind === 'asset'
        ? 'Exact host name, IP address or asset ID'
        : 'Plugin ID or link'
      : kind === 'document'
        ? 'Document ID or link'
        : kind === 'asset'
          ? 'Exact asset name or link'
          : 'Ticket number or link';
  return (
    <Modal
      title={t('Add reference')}
      onClose={onClose}
      footer={
        <Button variant="primary" onClick={onClose}>
          {t('Close')}
        </Button>
      }
    >
      <div className="space-y-3">
        {choices.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            {choices.map((c, i) => (
              <button
                key={c.label}
                type="button"
                onClick={() => setChoice(i)}
                className={cx(
                  'rounded-lg border px-3 py-1.5 text-sm',
                  i === choice
                    ? 'border-brand-600 bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-300'
                    : 'border-zinc-300 dark:border-zinc-700',
                )}
              >
                {c.label}
              </button>
            ))}
          </div>
        )}
        <input className="input" autoFocus placeholder={t(hint)} value={q} onChange={(e) => setQ(e.target.value)} />
        {search.isFetching && <Spinner />}
        {search.isError && <p className="text-sm text-red-600">{errorText(search.error)}</p>}
        {search.data && !search.isFetching && search.data.items.length === 0 && (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">{t('Nothing found.')}</p>
        )}
        <ul className="max-h-72 divide-y overflow-y-auto rounded-lg border empty:hidden">
          {(search.data?.items || []).map((r) => {
            const Icon = icon(r.kind);
            return (
              <li key={r.external_id} className="flex items-center gap-2.5 px-3 py-2 text-sm">
                <Icon className="size-4 shrink-0 text-zinc-400" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{r.title}</span>
                  <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
                    {sub(r, r.meta.plugin ? '' : r.external_id)}
                  </span>
                </span>
                {has(r) ? (
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">{t('Added')}</span>
                ) : (
                  <Button
                    size="sm"
                    loading={add.isPending && adding('external_id') === r.external_id}
                    onClick={() => add.mutate(r)}
                  >
                    {t('Add')}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
        <form
          className="flex gap-2 border-t pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (direct.trim()) add.mutate({ source, kind, lookup: direct.trim() });
          }}
        >
          <input
            className="input"
            placeholder={t(directHint)}
            value={direct}
            onChange={(e) => setDirect(e.target.value)}
          />
          <Button type="submit" disabled={!direct.trim()} loading={add.isPending && !!adding('lookup')}>
            {t('Add')}
          </Button>
        </form>
      </div>
    </Modal>
  );
}

/**
 * Documents in d.3, assets and tickets in TOPdesk, and vulnerabilities and assets in Tenable that belong to a record. Hidden when nothing is connected and
 * nothing is referenced. On a policy a d.3 document can be marked as its source; on a control a d.3 document can be
 * recorded as evidence.
 */
export function ReferencesCard({
  module,
  recordId,
  references,
  editable,
  rec,
}: {
  module: string;
  recordId: string;
  references: ExternalRef[];
  editable: boolean;
  rec?: Rec;
}) {
  const integrations = useIntegrations();
  const { me } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [proving, setProving] = useState<ExternalRef | null>(null);
  const changed = () => {
    void qc.invalidateQueries({ queryKey: ['record'] });
    void qc.invalidateQueries({ queryKey: ['activity'] });
    void qc.invalidateQueries({ queryKey: ['references-refresh', recordId] });
  };
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/references/${id}`, { method: 'DELETE' }),
    onSuccess: changed,
    onError: toast.error,
  });
  const role = useMutation({
    mutationFn: ({ id, source }: { id: string; source: boolean }) =>
      api(`/api/references/${id}/role`, { method: 'PUT', body: { role: source ? 'source' : null } }),
    onSuccess: changed,
    onError: toast.error,
  });
  const takeVersion = useMutation({
    // A draft takes the number directly. An approved document starts a revision with it; the version in force stays.
    mutationFn: (version: string) =>
      rec?.status === 'approved'
        ? api(`/api/records/${module}/${recordId}/document/revise`, { body: { fromSource: true } })
        : api(`/api/records/${module}/${recordId}`, { method: 'PATCH', body: { data: { version } } }),
    onSuccess: () => {
      changed();
      void qc.invalidateQueries({ queryKey: ['document'] });
      toast.ok(rec?.status === 'approved' ? t('Revision started') : t('Version taken over'));
    },
    onError: toast.error,
  });
  const connected =
    !!integrations &&
    (integrations.d3.enabled ||
      integrations.topdesk.enabled ||
      (!!TENABLE_KINDS[module] && !!integrations.tenable?.enabled));
  // The other systems are only read: what is referenced is looked up again, and what is gone there is shown from the copy kept here.
  const checkable = references.filter((r) => integrations?.[r.source]?.enabled);
  const stamp = checkable.map((r) => r.id).join(',');
  const fresh = useQuery({
    queryKey: ['references-refresh', recordId, stamp],
    queryFn: () => api<ExternalRef[]>(`/api/records/${module}/${recordId}/references/refresh`, { method: 'POST' }),
    enabled: stamp !== '',
    staleTime: 5 * 60_000,
    retry: false,
  });
  if (fresh.data) references = fresh.data;
  const isDoc = (r: ExternalRef) => r.source === 'd3' && r.kind === 'document';
  const sourceOf = module === 'policies' && editable;
  const proves = module === 'controls' && !!rec && can(me, 'evidence.create') && rec.data.assurance !== 'not_required';
  if (!connected && references.length === 0) return null;
  const label = (r: ExternalRef) =>
    `${integrations?.[r.source]?.label ?? r.source}${r.meta.number || r.meta.plugin ? '' : ` · ${L(integrations?.[r.source]?.kinds.find((k) => k.key === r.kind)?.label) || r.kind}`}`;
  return (
    <>
      <Card
        title={t('References')}
        pad={false}
        actions={
          editable &&
          connected && (
            <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => setAdding(true)}>
              {t('Add')}
            </Button>
          )
        }
      >
        {references.length === 0 ? (
          <p className="p-5 text-sm text-zinc-500 dark:text-zinc-400">{t('No references yet.')}</p>
        ) : (
          <ul className="divide-y">
            {references.map((r) => {
              const Icon = icon(r.kind);
              return (
                <li key={r.id} className="group flex items-center gap-2 px-5 py-2.5 text-sm">
                  <Icon className="size-3.5 shrink-0 text-zinc-400" />
                  {r.gone_at ? (
                    <div className="min-w-0 flex-1">
                      <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
                        {sub(r, label(r))}
                      </span>
                      <span className="block truncate text-zinc-600 dark:text-zinc-300">{r.title}</span>
                      <span className="block truncate text-xs text-amber-700 dark:text-amber-400">
                        {t(GONE[r.source])} · {t('copy from')} {fmtDate(r.seen_at ?? r.created_at ?? r.gone_at)}
                      </span>
                      {r.role === 'source' && <Badge color="blue">{t('Source document')}</Badge>}
                    </div>
                  ) : (
                    <div className="min-w-0 flex-1">
                      <a href={r.url || undefined} target="_blank" rel="noopener noreferrer" className="block">
                        <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
                          {sub(r, label(r))}
                          {r.meta.archived === 'yes' && ` · ${t('Archived in TOPdesk')}`}
                        </span>
                        <span className="flex items-center gap-1 hover:text-brand-600 dark:hover:text-brand-400">
                          <span className="truncate">{r.title}</span>
                          {r.url && <ExternalLink className="size-3 shrink-0 text-zinc-400" />}
                        </span>
                      </a>
                      {r.role === 'source' && (
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                          <Badge color="blue">{t('Source document')}</Badge>
                          {rec && r.meta.version && !sameVersion(r.meta.version, rec.data.version) && (
                            <span className="text-amber-700 dark:text-amber-400">
                              {t('d.3 has version')} {r.meta.version}, {t('the policy')}{' '}
                              {recOf<{ version: string }>(rec).data.version || '—'}
                              {editable && (rec.status === 'draft' || rec.status === 'approved') && (
                                <button
                                  type="button"
                                  className="ml-2 font-medium text-brand-600 hover:underline disabled:opacity-50 dark:text-brand-400"
                                  disabled={takeVersion.isPending}
                                  onClick={() => takeVersion.mutate(r.meta.version)}
                                >
                                  {rec.status === 'approved' ? t('Start revision from d.3') : t('Take over')}
                                </button>
                              )}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                  {proves && isDoc(r) && !r.gone_at && (
                    <button
                      title={t('Record as evidence')}
                      aria-label={t('Record as evidence')}
                      className="rounded p-1 text-zinc-400 opacity-0 group-hover:opacity-100 hover:text-brand-600 focus:opacity-100"
                      onClick={() => setProving(r)}
                    >
                      <BadgeCheck className="size-3.5" />
                    </button>
                  )}
                  {sourceOf && isDoc(r) && (
                    <button
                      title={t(r.role === 'source' ? 'Not the source document' : 'Use as source document')}
                      aria-label={t(r.role === 'source' ? 'Not the source document' : 'Use as source document')}
                      aria-pressed={r.role === 'source'}
                      className={cx(
                        'rounded p-1 hover:text-brand-600 focus:opacity-100',
                        r.role === 'source'
                          ? 'text-brand-600 dark:text-brand-400'
                          : 'text-zinc-400 opacity-0 group-hover:opacity-100',
                      )}
                      onClick={() => role.mutate({ id: r.id, source: r.role !== 'source' })}
                    >
                      <BookMarked className="size-3.5" />
                    </button>
                  )}
                  {editable && (
                    <button
                      aria-label={t('Delete')}
                      className="rounded p-1 text-zinc-400 opacity-0 group-hover:opacity-100 hover:text-red-600 focus:opacity-100"
                      onClick={() => remove.mutate(r.id)}
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      {adding && integrations && (
        <AddReference
          module={module}
          recordId={recordId}
          integrations={integrations}
          existing={references}
          onClose={() => setAdding(false)}
        />
      )}
      {proving && rec && <EvidenceModal control={rec} doc={proving} onClose={() => setProving(null)} />}
    </>
  );
}
