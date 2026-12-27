import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Camera, ChevronDown, ChevronRight, Download, Plus, Trash2, Wand2, X } from 'lucide-react';
import { api, type Label } from '../api';
import { L, t, fmtDate } from '../i18n';
import { can, useApp } from '../app-context';
import { Badge, Button, Card, Empty, FormRow, Modal, PageHeader, Spinner, ask, cx, useToast } from '../components/ui';
import { CompareButton } from './FrameworkCompare';

type Stats = {
  total: number;
  applicable: number;
  assessed: number;
  average: number | null;
  target: number | null;
  belowTarget: number;
  coverage: Record<string, number>;
};
type Level = { value: number; label: Label; description?: Label };
type Group = { code: string; title: Label; parent?: string; description?: Label; stats: Stats };
type Control = { id: string; ref: string; title: string; status: string; assurance: string | null };
type Requirement = {
  id: string;
  code: string;
  group: string;
  title: Label;
  text: string | null;
  suggest: string[];
  applicable: boolean;
  maturity: number | null;
  target: number | null;
  ownTarget: number | null;
  note: string;
  assessedAt: string | null;
  assessedBy: string | null;
  controls: Control[];
  coverage: string;
  gap: number | null;
};
export type FrameworkBrief = {
  id: string;
  key: string;
  name: string;
  version: string;
  description: Label;
  builtin: boolean;
  scale: Level[];
  max: number;
  defaultTarget: number | null;
  stats: Stats;
  groups: Group[];
};
type Framework = FrameworkBrief & {
  requirements: Requirement[];
  snapshots: {
    id: string;
    taken_at: string;
    label: string;
    average: number | null;
    target: number | null;
    data: { groups: Record<string, { average: number | null }> };
  }[];
};

const COVERAGE: Record<string, [string, string]> = {
  none: ['No control', 'gray'],
  mapped: ['Control mapped', 'amber'],
  implemented: ['Implemented', 'blue'],
  proven: ['Proven', 'green'],
};
const num = (v: number | null | undefined, d = 1) =>
  v === null || v === undefined
    ? '–'
    : v.toLocaleString('de-CH', { minimumFractionDigits: d, maximumFractionDigits: d });

/** A maturity bar with the target as a tick. The numbers are always printed next to it. */
export function MaturityBar({
  value,
  target,
  max,
  className,
}: {
  value: number | null;
  target: number | null;
  max: number;
  className?: string;
}) {
  const short = value !== null && target !== null && value < target;
  return (
    <div
      className={cx('relative h-2.5 rounded-full bg-zinc-100 dark:bg-zinc-800', className)}
      role="img"
      aria-label={`${num(value)} / ${max}${target !== null ? `, ${t('Target')} ${num(target)}` : ''}`}
    >
      {value !== null && (
        <div
          className={cx('h-full rounded-full', short ? 'bg-amber-500' : 'bg-brand-500')}
          style={{ width: `${Math.max(2, (value / max) * 100)}%` }}
        />
      )}
      {target !== null && (
        <div
          className="absolute -top-1 h-4.5 w-0.5 rounded bg-zinc-800 dark:bg-zinc-100"
          style={{ left: `calc(${(target / max) * 100}% - 1px)` }}
          title={`${t('Target')} ${num(target)}`}
        />
      )}
    </div>
  );
}

export function Frameworks() {
  const { me } = useApp();
  const nav = useNavigate();
  const [creating, setCreating] = useState(false);
  const { data } = useQuery({ queryKey: ['frameworks'], queryFn: () => api<FrameworkBrief[]>('/api/frameworks') });
  if (!data) return <Spinner />;
  return (
    <>
      <PageHeader
        title={t('Frameworks')}
        subtitle={t('Rate each requirement, set a target and see which controls cover it.')}
        actions={
          can(me, 'frameworks.manage') && (
            <Button icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
              {t('Own framework')}
            </Button>
          )
        }
      />
      <div className="grid gap-4 lg:grid-cols-2">
        {data.map((f) => {
          const covered = f.stats.applicable - f.stats.coverage.none;
          return (
            <Link
              key={f.id}
              to={`/frameworks/${f.key}`}
              className="card block p-5 transition hover:border-brand-300 hover:shadow-sm dark:hover:border-brand-700"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-semibold">
                    {f.name} <span className="font-normal text-zinc-500">{f.version}</span>
                  </h2>
                  <p className="mt-1 line-clamp-2 text-sm text-zinc-500">{L(f.description)}</p>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-2xl font-semibold tabular-nums">
                    {num(f.stats.average)}
                    <span className="text-sm font-normal text-zinc-500"> / {f.max}</span>
                  </div>
                  <div className="text-xs text-zinc-500">
                    {f.stats.target !== null ? `${t('Target')} ${num(f.stats.target)}` : t('No target set')}
                  </div>
                </div>
              </div>
              <MaturityBar value={f.stats.average} target={f.stats.target} max={f.max} className="mt-4" />
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-zinc-500">
                <span>
                  {f.stats.assessed} / {f.stats.applicable} {t('rated')}
                </span>
                <span>
                  {covered} / {f.stats.applicable} {t('covered by controls')}
                </span>
                {f.stats.belowTarget > 0 && (
                  <span className="font-medium text-amber-700 dark:text-amber-400">
                    {f.stats.belowTarget} {t('below target')}
                  </span>
                )}
              </div>
            </Link>
          );
        })}
      </div>
      {creating && <CreateFramework onClose={() => setCreating(false)} onDone={(key) => nav(`/frameworks/${key}`)} />}
    </>
  );
}

function CreateFramework({ onClose, onDone }: { onClose: () => void; onDone: (key: string) => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [version, setVersion] = useState('');
  const [text, setText] = useState('');
  const requirements = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [code, title, group] = l.split(/\t|;|\|/).map((x) => x.trim());
      return title ? { code, title, group } : { code: '', title: code };
    });
  const save = useMutation({
    mutationFn: () => api<Framework>('/api/frameworks', { body: { name, version, requirements } }),
    onSuccess: (f) => {
      void qc.invalidateQueries({ queryKey: ['frameworks'] });
      onDone(f.key);
    },
    onError: toast.error,
  });
  return (
    <Modal
      wide
      title={t('Own framework')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button
            variant="primary"
            loading={save.isPending}
            disabled={!name.trim() || !requirements.length}
            onClick={() => save.mutate()}
          >
            {t('Create')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <FormRow label={t('Name')} required>
              <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
            </FormRow>
          </div>
          <FormRow label={t('Version')}>
            <input className="input" value={version} onChange={(e) => setVersion(e.target.value)} />
          </FormRow>
        </div>
        <FormRow
          label={`${t('Requirements')} (${requirements.length})`}
          hint={t(
            'One per line: code; requirement; group. Code and group are optional. Pasting from a spreadsheet works as well.',
          )}
        >
          <textarea
            className="input font-mono text-xs"
            rows={12}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={'C-1; Backups are encrypted; Data\nC-2; Incidents are reported within 24 hours; Operations'}
          />
        </FormRow>
      </div>
    </Modal>
  );
}

function ControlPicker({
  taken,
  onPick,
  onClose,
}: {
  taken: string[];
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const { data } = useQuery({
    queryKey: ['control-search', q],
    queryFn: () => api<{ items: any[] }>(`/api/records/controls?pageSize=40&q=${encodeURIComponent(q)}`),
  });
  return (
    <Modal title={t('Map a control')} onClose={onClose}>
      <input
        className="input mb-3"
        autoFocus
        placeholder={t('Search controls…')}
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <ul className="max-h-80 divide-y overflow-y-auto rounded-lg border">
        {(data?.items ?? [])
          .filter((c) => !taken.includes(c.id))
          .map((c) => (
            <li key={c.id}>
              <button
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800"
                onClick={() => onPick(c.id)}
              >
                <span className="w-20 shrink-0 font-mono text-xs text-zinc-500">{c.ref}</span>
                <span className="flex-1 truncate">{c.title}</span>
              </button>
            </li>
          ))}
      </ul>
    </Modal>
  );
}

function Row({ f, r, editable }: { f: Framework; r: Requirement; editable: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(r.note);
  const [picking, setPicking] = useState(false);
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['framework'] });
    void qc.invalidateQueries({ queryKey: ['frameworks'] });
  };
  const rate = useMutation({
    mutationFn: (body: object) => api(`/api/frameworks/${f.id}/requirements/${r.id}`, { method: 'PUT', body }),
    onSuccess: done,
    onError: toast.error,
  });
  const map = useMutation({
    mutationFn: (controls: string[]) =>
      api(`/api/frameworks/${f.id}/requirements/${r.id}/controls`, { method: 'PUT', body: { controls } }),
    onSuccess: () => {
      done();
      setPicking(false);
    },
    onError: toast.error,
  });
  const [label, color] = COVERAGE[r.coverage];
  return (
    <li className={cx(!r.applicable && 'opacity-60')}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-2.5">
        <button
          className="flex min-w-0 flex-1 items-start gap-2 text-left text-sm"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
        >
          {open ? (
            <ChevronDown className="mt-0.5 size-4 shrink-0 text-zinc-400" />
          ) : (
            <ChevronRight className="mt-0.5 size-4 shrink-0 text-zinc-400" />
          )}
          <span className="w-20 shrink-0 font-mono text-xs leading-5 text-zinc-500">{r.code}</span>
          <span className="min-w-0 flex-1">
            {L(r.title)}
            {r.note && <span className="ml-2 text-xs text-zinc-400">· {t('Note')}</span>}
          </span>
        </button>
        {r.applicable ? (
          <>
            <Badge color={color}>
              {t(label)}
              {r.controls.length ? ` · ${r.controls.length}` : ''}
            </Badge>
            <div className="flex items-center gap-0.5" role="group" aria-label={t('Maturity')}>
              {f.scale.map((s) => (
                <button
                  key={s.value}
                  disabled={!editable || rate.isPending}
                  title={`${s.value}: ${L(s.label)}`}
                  onClick={() => rate.mutate({ maturity: r.maturity === s.value ? null : s.value })}
                  className={cx(
                    'size-7 rounded-md text-xs font-medium tabular-nums transition',
                    r.maturity === s.value
                      ? r.target !== null && s.value < r.target
                        ? 'bg-amber-500 text-white'
                        : 'bg-brand-600 text-white'
                      : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800',
                    editable && r.maturity !== s.value && 'hover:bg-zinc-200 dark:hover:bg-zinc-700',
                    r.target !== null &&
                      Math.ceil(r.target) === s.value &&
                      'ring-2 ring-zinc-400 ring-offset-1 dark:ring-offset-zinc-900',
                  )}
                >
                  {s.value}
                </button>
              ))}
            </div>
          </>
        ) : (
          <Badge>{t('Not applicable')}</Badge>
        )}
      </div>
      {open && (
        <div className="grid gap-5 border-t bg-zinc-50/60 px-5 py-4 lg:grid-cols-2 dark:bg-zinc-950/30">
          <div className="space-y-3">
            {r.text && (
              <div>
                <div className="label">{t('Wording in the standard')}</div>
                <p lang="de" className="text-sm text-zinc-700 dark:text-zinc-300">
                  {r.text}
                </p>
              </div>
            )}
            <FormRow
              label={t('Note')}
              hint={
                r.assessedAt
                  ? `${t('Rated')} ${fmtDate(r.assessedAt)}${r.assessedBy ? ` · ${r.assessedBy}` : ''}`
                  : undefined
              }
            >
              <textarea
                className="input"
                rows={3}
                disabled={!editable}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                onBlur={() => {
                  if (note !== r.note) rate.mutate({ note });
                }}
                placeholder={t('How is this met today, and what is missing for the next level?')}
              />
            </FormRow>
            <div className="flex flex-wrap items-end gap-4">
              <FormRow
                label={t('Own target')}
                hint={f.defaultTarget !== null ? `${t('Default')}: ${num(f.defaultTarget, 0)}` : undefined}
              >
                <select
                  className="input w-40"
                  disabled={!editable}
                  value={r.ownTarget ?? ''}
                  onChange={(e) => rate.mutate({ target: e.target.value === '' ? null : Number(e.target.value) })}
                >
                  <option value="">{t('Default')}</option>
                  {f.scale.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.value}: {L(s.label)}
                    </option>
                  ))}
                </select>
              </FormRow>
              <label className="mb-2 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="accent-brand-600"
                  disabled={!editable}
                  checked={r.applicable}
                  onChange={(e) => rate.mutate({ applicable: e.target.checked })}
                />
                {t('Applies to us')}
              </label>
            </div>
            {r.maturity !== null && (
              <p className="text-xs text-zinc-500">
                {r.maturity}:{' '}
                {L(f.scale.find((s) => s.value === r.maturity)?.description) ||
                  L(f.scale.find((s) => s.value === r.maturity)?.label)}
              </p>
            )}
          </div>
          <div>
            <div className="label">{t('Controls that cover this')}</div>
            {r.controls.length === 0 && (
              <p className="text-sm text-zinc-500">
                {t('No control is mapped yet.')}
                {r.suggest.length > 0 && ` ${t('Suggested')}: ${r.suggest.join(', ')}`}
              </p>
            )}
            <ul className="space-y-1">
              {r.controls.map((c) => (
                <li key={c.id} className="flex items-center gap-2 text-sm">
                  <Link
                    to={`/m/controls/${c.id}`}
                    className="min-w-0 flex-1 truncate hover:text-brand-600 dark:hover:text-brand-400"
                  >
                    <span className="mr-2 font-mono text-xs text-zinc-500">{c.ref}</span>
                    {c.title}
                  </Link>
                  <Badge
                    color={
                      c.assurance === 'proven'
                        ? 'green'
                        : c.assurance === 'failed'
                          ? 'red'
                          : c.assurance === 'stale'
                            ? 'amber'
                            : 'gray'
                    }
                  >
                    {t(
                      c.assurance === 'proven'
                        ? 'Proven'
                        : c.assurance === 'failed'
                          ? 'Test failed'
                          : c.assurance === 'stale'
                            ? 'Evidence expired'
                            : c.status === 'implemented'
                              ? 'No evidence'
                              : 'Not implemented',
                    )}
                  </Badge>
                  {editable && (
                    <button
                      aria-label={t('Remove')}
                      className="rounded p-1 text-zinc-400 hover:text-red-600"
                      onClick={() => map.mutate(r.controls.filter((x) => x.id !== c.id).map((x) => x.id))}
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {editable && (
              <Button
                size="sm"
                variant="ghost"
                className="mt-2"
                icon={<Plus className="size-3.5" />}
                onClick={() => setPicking(true)}
              >
                {t('Map a control')}
              </Button>
            )}
          </div>
        </div>
      )}
      {picking && (
        <ControlPicker
          taken={r.controls.map((c) => c.id)}
          onClose={() => setPicking(false)}
          onPick={(id) => map.mutate([...r.controls.map((c) => c.id), id])}
        />
      )}
    </li>
  );
}

const FILTERS = [
  ['all', 'All'],
  ['gap', 'Below target'],
  ['unrated', 'Not rated'],
  ['uncovered', 'No control'],
  ['unproven', 'Not proven'],
] as const;

export function FrameworkDetail() {
  const { key } = useParams();
  const { me } = useApp();
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('all');
  const [q, setQ] = useState('');
  const [closed, setClosed] = useState<string[]>([]);
  const { data: f, error } = useQuery({
    queryKey: ['framework', key],
    queryFn: () => api<Framework>(`/api/frameworks/${key}`),
  });
  const editable = can(me, 'frameworks.manage');
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['framework'] });
    void qc.invalidateQueries({ queryKey: ['frameworks'] });
  };
  const setTarget = useMutation({
    mutationFn: (v: number | null) => api(`/api/frameworks/${f!.id}`, { method: 'PATCH', body: { defaultTarget: v } }),
    onSuccess: done,
    onError: toast.error,
  });
  const suggest = useMutation({
    mutationFn: () => api<{ added: number }>(`/api/frameworks/${f!.id}/apply-suggestions`, { method: 'POST' }),
    onSuccess: (r) => {
      done();
      toast.ok(`${r.added} ${t('mappings added')}`);
    },
    onError: toast.error,
  });
  const snapshot = useMutation({
    mutationFn: (label: string) => api(`/api/frameworks/${f!.id}/snapshots`, { body: { label } }),
    onSuccess: () => {
      done();
      toast.ok(t('Snapshot saved'));
    },
    onError: toast.error,
  });
  const remove = useMutation({
    mutationFn: () => api(`/api/frameworks/${f!.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      done();
      void nav('/frameworks');
    },
    onError: toast.error,
  });

  const shown = useMemo(
    () =>
      (f?.requirements ?? []).filter((r) => {
        if (q && !`${r.code} ${r.title.en} ${r.title.de} ${r.note}`.toLowerCase().includes(q.toLowerCase()))
          return false;
        if (filter === 'all') return true;
        if (!r.applicable) return false;
        return filter === 'gap'
          ? (r.gap ?? 0) > 0
          : filter === 'unrated'
            ? r.maturity === null
            : filter === 'uncovered'
              ? r.coverage === 'none'
              : r.coverage !== 'proven';
      }),
    [f, filter, q],
  );

  if (error)
    return (
      <Empty
        title={t('Page not found')}
        action={
          <Link to="/frameworks">
            <Button>{t('Back')}</Button>
          </Link>
        }
      />
    );
  if (!f) return <Spinner />;
  const top = f.groups.filter((g) => !g.parent);
  const leaves = f.groups.filter((g) => g.parent || !f.groups.some((x) => x.parent === g.code));
  const sections = leaves.length
    ? leaves.map((g) => ({ g, items: shown.filter((r) => r.group === g.code) })).filter((s) => s.items.length)
    : [];
  const loose = shown.filter((r) => !leaves.some((g) => g.code === r.group));
  const last = f.snapshots.at(-1);
  const hasSuggestions = f.requirements.some((r) => r.suggest.length && !r.controls.length);

  return (
    <>
      <Link
        to="/frameworks"
        className="no-print mb-3 inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
      >
        <ArrowLeft className="size-4" />
        {t('Frameworks')}
      </Link>
      <PageHeader
        title={
          <>
            {f.name} <span className="font-normal text-zinc-500">{f.version}</span>
          </>
        }
        subtitle={L(f.description)}
        actions={
          <>
            {editable && hasSuggestions && (
              <Button
                icon={<Wand2 className="size-4" />}
                loading={suggest.isPending}
                onClick={() => suggest.mutate()}
                title={t(
                  'Maps the Annex A controls that usually cover each requirement. You can change every mapping afterwards.',
                )}
              >
                {t('Apply suggested mappings')}
              </Button>
            )}
            {editable && (
              <Button
                icon={<Camera className="size-4" />}
                loading={snapshot.isPending}
                onClick={() => {
                  const label = prompt(t('Name of the snapshot, for example "Self-assessment 2026"'));
                  if (label !== null) snapshot.mutate(label);
                }}
              >
                {t('Save snapshot')}
              </Button>
            )}
            <CompareButton current={f} />
            <a href={`/api/frameworks/${f.id}/export.csv`}>
              <Button icon={<Download className="size-4" />}>CSV</Button>
            </a>
            {can(me, 'controls.read') && can(me, 'evidence.read') && (
              <a
                href={`/api/frameworks/${f.id}/evidence-package.zip`}
                download
                title={t(
                  'The requirements, the controls mapped to them, their evidence and all attached files as one ZIP for the auditor.',
                )}
              >
                <Button icon={<Download className="size-4" />}>{t('Evidence package')}</Button>
              </a>
            )}
            {editable && !f.builtin && (
              <Button
                variant="ghost"
                icon={<Trash2 className="size-4" />}
                onClick={async () => {
                  if (await ask(t('Delete this framework with all ratings?'))) remove.mutate();
                }}
              >
                {t('Delete')}
              </Button>
            )}
          </>
        }
      />

      <div className="mb-6 grid gap-4 lg:grid-cols-3">
        <Card>
          <div className="text-xs font-medium text-zinc-500">{t('Average maturity')}</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-3xl font-semibold tabular-nums">{num(f.stats.average)}</span>
            <span className="text-sm text-zinc-500">/ {f.max}</span>
            {last && last.average !== null && f.stats.average !== null && (
              <span className="text-xs text-zinc-500">
                {f.stats.average - last.average >= 0 ? '+' : ''}
                {num(f.stats.average - last.average, 2)} {t('since')} {fmtDate(last.taken_at)}
              </span>
            )}
          </div>
          <MaturityBar value={f.stats.average} target={f.stats.target} max={f.max} className="mt-3" />
          <div className="mt-4 flex items-center gap-2 text-sm">
            <span className="text-zinc-500">{t('Target')}</span>
            {editable ? (
              <select
                className="input w-auto py-1"
                value={f.defaultTarget ?? ''}
                onChange={(e) => setTarget.mutate(e.target.value === '' ? null : Number(e.target.value))}
                aria-label={t('Target')}
              >
                <option value="">{t('No target set')}</option>
                {f.scale.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.value}: {L(s.label)}
                  </option>
                ))}
              </select>
            ) : (
              <span className="font-medium">{num(f.defaultTarget, 0)}</span>
            )}
          </div>
          <dl className="mt-4 grid grid-cols-3 gap-2 border-t pt-4 text-center text-xs text-zinc-500">
            <div>
              <dd className="text-lg font-semibold text-zinc-900 tabular-nums dark:text-zinc-100">
                {f.stats.assessed}
                <span className="text-xs font-normal text-zinc-500"> / {f.stats.applicable}</span>
              </dd>
              <dt>{t('rated')}</dt>
            </div>
            <div>
              <dd className="text-lg font-semibold text-zinc-900 tabular-nums dark:text-zinc-100">
                {f.stats.belowTarget}
              </dd>
              <dt>{t('below target')}</dt>
            </div>
            <div>
              <dd className="text-lg font-semibold text-zinc-900 tabular-nums dark:text-zinc-100">
                {f.stats.coverage.proven}
              </dd>
              <dt>{t('proven by evidence')}</dt>
            </div>
          </dl>
        </Card>
        <Card className="lg:col-span-2" title={top.length ? t('Maturity by area') : t('Coverage by controls')}>
          {top.length > 0 ? (
            <div className="space-y-3">
              {top.map((g) => {
                const before = last?.data.groups?.[g.code]?.average ?? null;
                return (
                  <div key={g.code} className="grid grid-cols-[minmax(0,11rem)_1fr_auto] items-center gap-3 text-sm">
                    <span className="truncate">
                      <span className="mr-1.5 font-mono text-xs text-zinc-500">{g.code}</span>
                      {L(g.title)}
                    </span>
                    <MaturityBar value={g.stats.average} target={g.stats.target} max={f.max} />
                    <span className="w-28 text-right tabular-nums">
                      {num(g.stats.average)}
                      {g.stats.target !== null && <span className="text-zinc-400"> / {num(g.stats.target)}</span>}
                      {before !== null && g.stats.average !== null && (
                        <span className="ml-1.5 text-xs text-zinc-500">
                          {g.stats.average - before >= 0 ? '+' : ''}
                          {num(g.stats.average - before)}
                        </span>
                      )}
                    </span>
                  </div>
                );
              })}
              <p className="pt-1 text-xs text-zinc-500">
                {t('Bar: average of the rated requirements. Tick: target.')}
                {last ? ` ${t('Change since the last snapshot')} (${last.label || fmtDate(last.taken_at)}).` : ''}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {Object.entries(COVERAGE).map(([k, [label]]) => (
                <div key={k} className="flex items-center gap-3 text-sm">
                  <span className="w-36 shrink-0 text-zinc-600 dark:text-zinc-400">{t(label)}</span>
                  <div className="h-2.5 flex-1 rounded-full bg-zinc-100 dark:bg-zinc-800">
                    <div
                      className="h-full rounded-full bg-brand-500"
                      style={{ width: `${f.stats.applicable ? (f.stats.coverage[k] / f.stats.applicable) * 100 : 0}%` }}
                    />
                  </div>
                  <span className="w-10 text-right tabular-nums">{f.stats.coverage[k]}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <details className="card mb-6 px-5 py-3 text-sm">
        <summary className="cursor-pointer font-medium">{t('Rating scale')}</summary>
        <dl className="mt-3 space-y-2">
          {f.scale.map((s) => (
            <div key={s.value} className="flex gap-3">
              <dt className="w-40 shrink-0 font-medium">
                <span className="mr-2 tabular-nums">{s.value}</span>
                {L(s.label)}
              </dt>
              <dd className="text-zinc-600 dark:text-zinc-400">{L(s.description)}</dd>
            </div>
          ))}
        </dl>
      </details>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border bg-white p-0.5 text-xs dark:bg-zinc-900">
          {FILTERS.map(([k, label]) => (
            <button
              key={k}
              onClick={() => setFilter(k)}
              className={cx(
                'rounded-md px-2.5 py-1.5',
                filter === k ? 'bg-zinc-100 font-medium dark:bg-zinc-800' : 'text-zinc-500',
              )}
            >
              {t(label)}
            </button>
          ))}
        </div>
        <input
          className="input w-56"
          placeholder={t('Filter requirements…')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <span className="text-xs text-zinc-500">
          {shown.length} / {f.requirements.length}
        </span>
      </div>

      <div className="space-y-4">
        {sections.map(({ g, items }) => {
          const isClosed = closed.includes(g.code);
          const parent = top.find((x) => x.code === g.parent);
          return (
            <Card key={g.code} pad={false}>
              <button
                className="flex w-full flex-wrap items-center gap-3 px-5 py-3 text-left"
                onClick={() => setClosed(isClosed ? closed.filter((c) => c !== g.code) : [...closed, g.code])}
                aria-expanded={!isClosed}
              >
                {isClosed ? (
                  <ChevronRight className="size-4 text-zinc-400" />
                ) : (
                  <ChevronDown className="size-4 text-zinc-400" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="text-sm font-semibold">
                    <span className="mr-2 font-mono text-xs text-zinc-500">{g.code}</span>
                    {L(g.title)}
                  </span>
                  {parent && <span className="ml-2 text-xs text-zinc-500">{L(parent.title)}</span>}
                </span>
                <MaturityBar value={g.stats.average} target={g.stats.target} max={f.max} className="w-32" />
                <span className="w-20 text-right text-sm tabular-nums">
                  {num(g.stats.average)}
                  {g.stats.target !== null && <span className="text-zinc-400"> / {num(g.stats.target)}</span>}
                </span>
              </button>
              {!isClosed && (
                <ul className="divide-y border-t">
                  {items.map((r) => (
                    <Row key={r.id} f={f} r={r} editable={editable} />
                  ))}
                </ul>
              )}
            </Card>
          );
        })}
        {loose.length > 0 && (
          <Card pad={false}>
            <ul className="divide-y">
              {loose.map((r) => (
                <Row key={r.id} f={f} r={r} editable={editable} />
              ))}
            </ul>
          </Card>
        )}
        {shown.length === 0 && (
          <Card>
            <Empty title={t('Nothing matches these filters.')} />
          </Card>
        )}
      </div>
    </>
  );
}
