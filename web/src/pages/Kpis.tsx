import { HttpRequestEditor, blankRequest, type HttpRequest } from '../components/HttpRequestEditor';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, FlaskConical, Pencil, Play, Plus, Trash2, X } from 'lucide-react';
import { api, type Label } from '../api';
import { L, t, fmtDate, fmtDateTime } from '../i18n';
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
import { OwnerSelect } from '../components/fields';

export type Cond = { all: Cond[] } | { any: Cond[] } | { not: Cond } | { field: string; op: string; value?: unknown };
export type Measure = {
  name: string;
  source: string;
  aggregate: string;
  field?: string;
  filter?: Cond;
  template?: string;
  archived?: boolean;
  query?: string;
  path?: string;
  module?: string;
  request?: HttpRequest;
  itemsPath?: string;
  nextPath?: string;
};
type Definition = { type: 'manual' } | { type: 'computed'; measures: Measure[]; formula: string };
export type Kpi = {
  id: string;
  name: string;
  description: string;
  unit: string;
  decimals: number;
  direction: 'up' | 'down';
  target: number | null;
  warn: number | null;
  frequency: string;
  definition: Definition;
  owner_id: string | null;
  owner: string | null;
  pinned: boolean;
  enabled: boolean;
  last_run_at: string | null;
  last_error: string | null;
  latest: { ts: string; value: number } | null;
  previous: { ts: string; value: number } | null;
  status: 'good' | 'warn' | 'bad' | 'none';
  trend: { ts: string; value: number }[];
  values?: { id: string; ts: string; value: number; note: string; source: string; created_by: string | null }[];
};
export type Sources = {
  topdesk: boolean;
  m365: boolean;
  ops: string[];
  aggregates: string[];
  frequencies: string[];
  presets: {
    key: string;
    requires: string | null;
    name: Label;
    description: Label;
    unit: string;
    direction: 'up' | 'down';
    target: number | null;
    frequency: string;
    definition: Definition;
  }[];
};
type TestResult = {
  value: number;
  measures: Record<string, { value: number; matched: number; total: number; sample: any[]; fields: string[] }>;
};

const STATUS: Record<string, [string, string]> = {
  good: ['On target', 'green'],
  warn: ['Close to target', 'amber'],
  bad: ['Off target', 'red'],
  none: ['No target', 'gray'],
};
export const kpiValue = (k: { unit: string; decimals: number }, v: number | null | undefined) =>
  v === null || v === undefined
    ? '—'
    : `${v.toLocaleString('de-CH', { minimumFractionDigits: k.decimals, maximumFractionDigits: k.decimals })}${k.unit ? (k.unit === '%' ? '%' : ` ${k.unit}`) : ''}`;
export function KpiStatus({ k }: { k: Kpi }) {
  const [label, color] = STATUS[k.status];
  return <Badge color={color}>{t(label)}</Badge>;
}

export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  if (values.length < 2) return <div className={className} />;
  const min = Math.min(...values),
    max = Math.max(...values),
    span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${28 - ((v - min) / span) * 24 - 2}`).join(' ');
  return (
    <svg viewBox="0 0 100 28" preserveAspectRatio="none" className={className} aria-hidden="true">
      <polyline
        points={pts}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Value over time with the target as a dashed line. Every point carries its value, and the table below lists them all. */
function Chart({ k }: { k: Kpi }) {
  const [hover, setHover] = useState<number | null>(null);
  const pts = k.trend;
  if (pts.length < 2) return <p className="text-sm text-zinc-500">{t('A chart appears once there are two values.')}</p>;
  const W = 720,
    H = 220,
    P = { l: 48, r: 16, t: 12, b: 26 };
  const ys = [...pts.map((p) => p.value), ...(k.target !== null ? [k.target] : [])];
  let lo = Math.min(...ys),
    hi = Math.max(...ys);
  if (lo === hi) {
    lo -= 1;
    hi += 1;
  }
  const pad = (hi - lo) * 0.1;
  lo = lo >= 0 && lo - pad < 0 ? 0 : lo - pad;
  hi += pad;
  const t0 = Date.parse(pts[0].ts),
    t1 = Date.parse(pts.at(-1)!.ts) || t0 + 1;
  const x = (ts: string) => P.l + ((Date.parse(ts) - t0) / Math.max(1, t1 - t0)) * (W - P.l - P.r);
  const y = (v: number) => P.t + (1 - (v - lo) / (hi - lo)) * (H - P.t - P.b);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => lo + f * (hi - lo));
  const h = hover !== null ? pts[hover] : null;
  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        aria-label={`${k.name}: ${pts.length} ${t('values')}`}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - r.left) / r.width) * W;
          let best = 0;
          pts.forEach((p, i) => {
            if (Math.abs(x(p.ts) - px) < Math.abs(x(pts[best].ts) - px)) best = i;
          });
          setHover(best);
        }}
      >
        {ticks.map((v) => (
          <g key={v}>
            <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} className="stroke-zinc-200 dark:stroke-zinc-800" />
            <text x={P.l - 8} y={y(v) + 4} textAnchor="end" className="fill-zinc-500 text-[11px] tabular-nums">
              {v.toLocaleString('de-CH', { maximumFractionDigits: hi - lo < 5 ? 1 : 0 })}
            </text>
          </g>
        ))}
        <text x={P.l} y={H - 6} className="fill-zinc-500 text-[11px]">
          {fmtDate(pts[0].ts)}
        </text>
        <text x={W - P.r} y={H - 6} textAnchor="end" className="fill-zinc-500 text-[11px]">
          {fmtDate(pts.at(-1)!.ts)}
        </text>
        {k.target !== null && (
          <g>
            <line
              x1={P.l}
              x2={W - P.r}
              y1={y(k.target)}
              y2={y(k.target)}
              strokeDasharray="5 4"
              className="stroke-zinc-500"
              strokeWidth="1.5"
            />
            <text
              x={W - P.r}
              y={y(k.target) - 5}
              textAnchor="end"
              className="fill-zinc-600 text-[11px] dark:fill-zinc-300"
            >
              {t('Target')} {kpiValue(k, k.target)}
            </text>
          </g>
        )}
        <polyline
          points={pts.map((p) => `${x(p.ts)},${y(p.value)}`).join(' ')}
          fill="none"
          className="stroke-brand-500"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {pts.length <= 60 &&
          pts.map((p, i) => (
            <circle
              key={i}
              cx={x(p.ts)}
              cy={y(p.value)}
              r={hover === i ? 5 : 3}
              className="fill-brand-500 stroke-white dark:stroke-zinc-900"
              strokeWidth="2"
            />
          ))}
        {h && <line x1={x(h.ts)} x2={x(h.ts)} y1={P.t} y2={H - P.b} className="stroke-zinc-400" strokeWidth="1" />}
      </svg>
      {h && (
        <div
          className="card pointer-events-none absolute top-0 px-2.5 py-1.5 text-xs shadow-lg"
          style={{ left: `min(calc(${(x(h.ts) / W) * 100}% + 8px), calc(100% - 9rem))` }}
        >
          <div className="font-semibold tabular-nums">{kpiValue(k, h.value)}</div>
          <div className="text-zinc-500">{fmtDateTime(h.ts)}</div>
        </div>
      )}
    </div>
  );
}

export function KpiTile({ k }: { k: Kpi }) {
  const delta = k.latest && k.previous ? k.latest.value - k.previous.value : null;
  return (
    <Link
      to={`/kpis/${k.id}`}
      className="card block p-4 transition hover:border-brand-300 hover:shadow-sm dark:hover:border-brand-700"
    >
      <div className="flex items-start justify-between gap-2">
        <span className="line-clamp-2 text-sm font-medium">{k.name}</span>
        <KpiStatus k={k} />
      </div>
      <div className="mt-2 flex items-end justify-between gap-3">
        <div>
          <div className="text-2xl font-semibold tabular-nums">{kpiValue(k, k.latest?.value)}</div>
          <div className="text-xs text-zinc-500">
            {k.target !== null
              ? `${t('Target')} ${k.direction === 'up' ? '≥' : '≤'} ${kpiValue(k, k.target)}`
              : t('No target set')}
            {delta !== null && delta !== 0 && (
              <span>
                {' '}
                · {delta > 0 ? '+' : ''}
                {delta.toLocaleString('de-CH', { maximumFractionDigits: Math.max(1, k.decimals) })}
              </span>
            )}
          </div>
        </div>
        <Sparkline values={k.trend.map((p) => p.value)} className="h-8 w-24 text-brand-500" />
      </div>
      {k.last_error && (
        <p className="mt-2 truncate text-xs text-red-600 dark:text-red-400" title={k.last_error}>
          {k.last_error}
        </p>
      )}
    </Link>
  );
}

export function Kpis() {
  const { me } = useApp();
  const [editing, setEditing] = useState(false);
  const nav = useNavigate();
  const { data } = useQuery({ queryKey: ['kpis'], queryFn: () => api<Kpi[]>('/api/kpis') });
  if (!data) return <Spinner />;
  return (
    <>
      <PageHeader
        title={t('KPIs')}
        subtitle={t('Figures you record by hand or compute from TOPdesk, Microsoft 365 and the registers.')}
        actions={
          can(me, 'kpis.manage') && (
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing(true)}>
              {t('New KPI')}
            </Button>
          )
        }
      />
      {data.length === 0 ? (
        <Card>
          <Empty
            title={t('No KPIs yet.')}
            hint={t('Start with a ready-made one, for example the share of users with MFA, or define your own.')}
          />
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {data.map((k) => (
            <KpiTile key={k.id} k={k} />
          ))}
        </div>
      )}
      {editing && <KpiEditor onClose={() => setEditing(false)} onSaved={(k) => nav(`/kpis/${k.id}`)} />}
    </>
  );
}

export function KpiDetail() {
  const { id } = useParams();
  const { me } = useApp();
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  const { data: k, error } = useQuery({ queryKey: ['kpi', id], queryFn: () => api<Kpi>(`/api/kpis/${id}`) });
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['kpi'] });
    void qc.invalidateQueries({ queryKey: ['kpis'] });
    void qc.invalidateQueries({ queryKey: ['overview'] });
  };
  const add = useMutation({
    mutationFn: () =>
      api(`/api/kpis/${id}/values`, {
        body: { value: Number(value.replace(',', '.')), date: date || undefined, note },
      }),
    onSuccess: () => {
      setValue('');
      setNote('');
      done();
    },
    onError: toast.error,
  });
  const run = useMutation({
    mutationFn: () => api(`/api/kpis/${id}/run`, { method: 'POST' }),
    onSuccess: () => {
      done();
      toast.ok(t('Computed'));
    },
    onError: (e) => {
      done();
      toast.error(e);
    },
  });
  const delValue = useMutation({
    mutationFn: (vid: string) => api(`/api/kpis/${id}/values/${vid}`, { method: 'DELETE' }),
    onSuccess: done,
    onError: toast.error,
  });
  const remove = useMutation({
    mutationFn: () => api(`/api/kpis/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      done();
      void nav('/kpis');
    },
    onError: toast.error,
  });
  if (error)
    return (
      <Empty
        title={t('Page not found')}
        action={
          <Link to="/kpis">
            <Button>{t('Back')}</Button>
          </Link>
        }
      />
    );
  if (!k) return <Spinner />;
  const editable = can(me, 'kpis.manage');
  const computed = k.definition.type === 'computed';
  return (
    <>
      <Link
        to="/kpis"
        className="no-print mb-3 inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
      >
        <ArrowLeft className="size-4" />
        {t('KPIs')}
      </Link>
      <PageHeader
        title={k.name}
        subtitle={k.description}
        actions={
          editable && (
            <>
              {computed && (
                <Button icon={<Play className="size-4" />} loading={run.isPending} onClick={() => run.mutate()}>
                  {t('Compute now')}
                </Button>
              )}
              <Button icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>
                {t('Edit')}
              </Button>
              <Button
                variant="ghost"
                icon={<Trash2 className="size-4" />}
                onClick={async () => {
                  if (await ask(t('Delete this KPI with all its values?'))) remove.mutate();
                }}
              >
                {t('Delete')}
              </Button>
            </>
          )
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2" title={t('Over time')}>
          <Chart k={k} />
        </Card>
        <Card>
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-500">{t('Latest value')}</span>
            <KpiStatus k={k} />
          </div>
          <div className="mt-1 text-3xl font-semibold tabular-nums">{kpiValue(k, k.latest?.value)}</div>
          <div className="text-xs text-zinc-500">{k.latest ? fmtDateTime(k.latest.ts) : t('No value yet')}</div>
          <dl className="mt-4 space-y-2 border-t pt-4 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-zinc-500">{t('Target')}</dt>
              <dd className="tabular-nums">
                {k.target !== null ? `${k.direction === 'up' ? '≥' : '≤'} ${kpiValue(k, k.target)}` : '—'}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-zinc-500">{t('Warning from')}</dt>
              <dd className="tabular-nums">{kpiValue(k, k.warn)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-zinc-500">{t('Source')}</dt>
              <dd>{computed ? `${t('Computed')} · ${t(k.frequency)}` : t('Recorded by hand')}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-zinc-500">{t('Owner')}</dt>
              <dd>{k.owner || '—'}</dd>
            </div>
            {computed && (
              <div className="flex justify-between gap-3">
                <dt className="text-zinc-500">{t('Last run')}</dt>
                <dd>{k.last_run_at ? fmtDateTime(k.last_run_at) : '—'}</dd>
              </div>
            )}
          </dl>
          {k.last_error && (
            <p className="mt-3 rounded-lg bg-red-50 p-2.5 text-xs text-red-700 dark:bg-red-500/10 dark:text-red-400">
              {k.last_error}
            </p>
          )}
          {computed && k.definition.type === 'computed' && (
            <p className="mt-3 font-mono text-xs break-words text-zinc-500">= {k.definition.formula}</p>
          )}
        </Card>
        <Card className="lg:col-span-3" title={t('Values')} pad={false}>
          {editable && (
            <form
              className="flex flex-wrap items-end gap-3 border-b px-5 py-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (value.trim()) add.mutate();
              }}
            >
              <FormRow label={`${t('Value')}${k.unit ? ` (${k.unit})` : ''}`}>
                <input
                  className="input w-32"
                  inputMode="decimal"
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                />
              </FormRow>
              <FormRow label={t('Date')}>
                <input type="date" className="input w-40" value={date} onChange={(e) => setDate(e.target.value)} />
              </FormRow>
              <div className="min-w-40 flex-1">
                <FormRow label={t('Note')}>
                  <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
                </FormRow>
              </div>
              <Button variant="primary" type="submit" loading={add.isPending} disabled={!value.trim()}>
                {t('Add value')}
              </Button>
            </form>
          )}
          {!k.values?.length ? (
            <p className="p-5 text-sm text-zinc-500">{t('No value yet')}</p>
          ) : (
            <div className="max-h-96 overflow-y-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b">
                    <th className="th">{t('Date')}</th>
                    <th className="th text-right">{t('Value')}</th>
                    <th className="th">{t('Source')}</th>
                    <th className="th">{t('Note')}</th>
                    <th className="th" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {k.values.map((v) => (
                    <tr key={v.id}>
                      <td className="td tabular-nums">{fmtDateTime(v.ts)}</td>
                      <td className="td text-right font-medium tabular-nums">{kpiValue(k, v.value)}</td>
                      <td className="td text-zinc-500">
                        {v.source === 'manual' ? v.created_by || t('Recorded by hand') : t('Computed')}
                      </td>
                      <td className="td text-zinc-500">{v.note}</td>
                      <td className="td text-right">
                        {editable && (
                          <button
                            aria-label={t('Delete')}
                            className="rounded p-1 text-zinc-400 hover:text-red-600"
                            onClick={() => delValue.mutate(v.id)}
                          >
                            <X className="size-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
      {editing && <KpiEditor kpi={k} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />}
    </>
  );
}

// ----- editor -----

const NO_VALUE = ['empty', 'not_empty', 'true', 'false'];
const OP_LABEL: Record<string, string> = {
  eq: 'is',
  ne: 'is not',
  contains: 'contains',
  not_contains: 'does not contain',
  starts_with: 'starts with',
  ends_with: 'ends with',
  in: 'is one of',
  not_in: 'is none of',
  gt: '>',
  gte: '≥',
  lt: '<',
  lte: '≤',
  empty: 'is empty',
  not_empty: 'is filled',
  true: 'is checked',
  false: 'is not checked',
  older_than_days: 'older than (days)',
  newer_than_days: 'within the last (days)',
};

export function CondEditor({
  value,
  onChange,
  onRemove,
  ops,
  listId,
}: {
  value: Cond;
  onChange: (c: Cond) => void;
  onRemove?: () => void;
  ops: string[];
  listId: string;
}) {
  const negated = 'not' in value;
  const inner = negated ? value.not : value;
  const wrap = (c: Cond) => onChange(negated ? { not: c } : c);
  if ('field' in inner) {
    const list = inner.op === 'in' || inner.op === 'not_in';
    return (
      <div className="flex flex-wrap items-center gap-2">
        <input
          className="input w-48 font-mono text-xs"
          list={listId}
          placeholder={t('field or path.to.field')}
          value={inner.field}
          onChange={(e) => wrap({ ...inner, field: e.target.value })}
          aria-label={t('Field')}
        />
        <select
          className="input w-44"
          value={inner.op}
          onChange={(e) => wrap({ ...inner, op: e.target.value })}
          aria-label={t('Comparison')}
        >
          {ops.map((o) => (
            <option key={o} value={o}>
              {t(OP_LABEL[o] ?? o)}
            </option>
          ))}
        </select>
        {!NO_VALUE.includes(inner.op) && (
          <input
            className="input min-w-32 flex-1"
            placeholder={list ? t('Values, separated by commas') : t('Value')}
            aria-label={t('Value')}
            value={Array.isArray(inner.value) ? inner.value.join(', ') : String(inner.value ?? '')}
            onChange={(e) =>
              wrap({
                ...inner,
                value: list
                  ? e.target.value
                      .split(',')
                      .map((x) => x.trim())
                      .filter(Boolean)
                  : e.target.value,
              })
            }
          />
        )}
        {onRemove && (
          <button
            type="button"
            aria-label={t('Remove')}
            className="rounded p-1 text-zinc-400 hover:text-red-600"
            onClick={onRemove}
          >
            <X className="size-4" />
          </button>
        )}
      </div>
    );
  }
  const kind = 'any' in inner ? 'any' : 'all';
  const items: Cond[] = (inner as any)[kind] ?? [];
  const set = (next: Cond[]) => wrap({ [kind]: next } as Cond);
  return (
    <div className="rounded-lg border border-dashed p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <select
          className="input w-auto py-1"
          value={`${negated ? 'not_' : ''}${kind}`}
          aria-label={t('How the conditions combine')}
          onChange={(e) => {
            const [neg, k] = e.target.value.startsWith('not_')
              ? [true, e.target.value.slice(4)]
              : [false, e.target.value];
            const g = { [k]: items } as Cond;
            onChange(neg ? { not: g } : g);
          }}
        >
          <option value="all">{t('All of these apply')}</option>
          <option value="any">{t('At least one applies')}</option>
          <option value="not_any">{t('None of these apply')}</option>
          <option value="not_all">{t('Not all of these apply')}</option>
        </select>
        <div className="ml-auto flex gap-1">
          <Button
            size="sm"
            variant="ghost"
            icon={<Plus className="size-3.5" />}
            onClick={() => set([...items, { field: '', op: 'eq', value: '' }])}
          >
            {t('Condition')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={<Plus className="size-3.5" />}
            onClick={() => set([...items, { any: [{ field: '', op: 'eq', value: '' }] }])}
          >
            {t('Group')}
          </Button>
          {onRemove && (
            <button
              type="button"
              aria-label={t('Remove')}
              className="rounded p-1 text-zinc-400 hover:text-red-600"
              onClick={onRemove}
            >
              <X className="size-4" />
            </button>
          )}
        </div>
      </div>
      <div className="space-y-2">
        {items.length === 0 && <p className="text-xs text-zinc-500">{t('No condition: every item counts.')}</p>}
        {items.map((c, i) => (
          <CondEditor
            key={i}
            value={c}
            ops={ops}
            listId={listId}
            onChange={(n) => set(items.map((x, j) => (j === i ? n : x)))}
            onRemove={() => set(items.filter((_x, j) => j !== i))}
          />
        ))}
      </div>
    </div>
  );
}

const SOURCE_LABEL: Record<string, string> = {
  topdesk_assets: 'TOPdesk assets',
  topdesk_incidents: 'TOPdesk tickets',
  graph: 'Microsoft 365 (Graph)',
  records: 'Register',
  http: 'HTTP request (any API)',
};

export function MeasureEditor({
  m,
  onChange,
  onRemove,
  sources,
  result,
}: {
  m: Measure;
  onChange: (m: Measure) => void;
  onRemove?: () => void;
  sources: Sources;
  result?: TestResult['measures'][string];
}) {
  const { meta } = useApp();
  const listId = `fields-${m.name}`;
  const templates = useQuery({
    queryKey: ['topdesk-templates'],
    queryFn: () => api<{ id: string; name: string }[]>('/api/kpis/sources/topdesk-templates'),
    enabled: m.source === 'topdesk_assets' && sources.topdesk,
    retry: false,
  });
  const mod = meta.modules.find((x) => x.key === m.module);
  const known =
    result?.fields ??
    (m.source === 'records' && mod
      ? ['status', 'title', 'owner', 'open', 'created_at', 'updated_at', ...mod.fields.map((f) => f.key)]
      : []);
  const off = (m.source.startsWith('topdesk') && !sources.topdesk) || (m.source === 'graph' && !sources.m365);
  return (
    <div className="rounded-xl border p-4">
      <datalist id={listId}>
        {known.map((f) => (
          <option key={f} value={f} />
        ))}
      </datalist>
      <div className="flex flex-wrap items-end gap-3">
        <FormRow label={t('Name in the formula')}>
          <input
            className="input w-28 font-mono"
            value={m.name}
            onChange={(e) => onChange({ ...m, name: e.target.value.replace(/[^a-zA-Z0-9_]/g, '') })}
          />
        </FormRow>
        <FormRow label={t('Source')}>
          <select
            className="input w-52"
            value={m.source}
            onChange={(e) =>
              onChange({
                name: m.name,
                aggregate: m.aggregate,
                source: e.target.value,
                ...(e.target.value === 'records' ? { module: 'controls' } : {}),
                ...(e.target.value === 'http' ? { request: blankRequest() } : {}),
              })
            }
          >
            {Object.entries(SOURCE_LABEL).map(([k, label]) => (
              <option key={k} value={k}>
                {t(label)}
              </option>
            ))}
          </select>
        </FormRow>
        {m.source === 'topdesk_assets' && (
          <FormRow label={t('Asset template')}>
            {templates.data?.length ? (
              <select
                className="input w-52"
                value={m.template ?? ''}
                onChange={(e) => onChange({ ...m, template: e.target.value })}
              >
                <option value="">{t('All templates')}</option>
                {templates.data.map((x) => (
                  <option key={x.id} value={x.name}>
                    {x.name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className="input w-52"
                placeholder={t('Name of the template')}
                value={m.template ?? ''}
                onChange={(e) => onChange({ ...m, template: e.target.value })}
              />
            )}
          </FormRow>
        )}
        {m.source === 'records' && (
          <FormRow label={t('Register')}>
            <select
              className="input w-52"
              value={m.module ?? ''}
              onChange={(e) => onChange({ ...m, module: e.target.value })}
            >
              {meta.modules.map((x) => (
                <option key={x.key} value={x.key}>
                  {L(x.labelPlural)}
                </option>
              ))}
            </select>
          </FormRow>
        )}
        {onRemove && (
          <Button
            variant="ghost"
            size="sm"
            className="mb-1 ml-auto"
            icon={<Trash2 className="size-3.5" />}
            onClick={onRemove}
          >
            {t('Remove')}
          </Button>
        )}
      </div>
      {m.source === 'graph' && (
        <div className="mt-3">
          <FormRow
            label={t('Graph request')}
            hint={t(
              'A GET path starting with /v1.0/ or /beta/. Use $select and $filter to keep the answer small. The app registration needs the matching application permission.',
            )}
          >
            <input
              className="input font-mono text-xs"
              placeholder="/v1.0/reports/authenticationMethods/userRegistrationDetails"
              value={m.path ?? ''}
              onChange={(e) => onChange({ ...m, path: e.target.value })}
            />
          </FormRow>
        </div>
      )}
      {m.source === 'http' && (
        <div className="mt-3 space-y-3">
          <HttpRequestEditor value={m.request ?? blankRequest()} onChange={(r) => onChange({ ...m, request: r })} />
          <div className="grid gap-3 sm:grid-cols-2">
            <FormRow
              label={t('Where the list is in the answer')}
              hint={t(
                'Path to the list of items, for example data.items. Empty: the answer itself, or the one object it is.',
              )}
            >
              <input
                className="input font-mono text-xs"
                placeholder="data.items"
                value={m.itemsPath ?? ''}
                onChange={(e) => onChange({ ...m, itemsPath: e.target.value })}
              />
            </FormRow>
            <FormRow
              label={t('Next page')}
              hint={t(
                'Optional. Path to the address of the next page, for example links.next. Followed on the same host only.',
              )}
            >
              <input
                className="input font-mono text-xs"
                placeholder="links.next"
                value={m.nextPath ?? ''}
                onChange={(e) => onChange({ ...m, nextPath: e.target.value })}
              />
            </FormRow>
          </div>
          <p className="text-xs text-zinc-500">
            {t(
              'Every item of the list can be filtered and counted below. To read a single number, leave the list path empty and use Largest value with the field of the number.',
            )}
          </p>
        </div>
      )}
      {m.source === 'topdesk_incidents' && (
        <div className="mt-3">
          <FormRow
            label={t('TOPdesk query (FIQL)')}
            hint={t('Optional. Narrows the tickets before they are counted, for example closed==false.')}
          >
            <input
              className="input font-mono text-xs"
              placeholder="closed==false"
              value={m.query ?? ''}
              onChange={(e) => onChange({ ...m, query: e.target.value })}
            />
          </FormRow>
        </div>
      )}
      {m.source === 'topdesk_assets' && (
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="accent-brand-600"
            checked={!!m.archived}
            onChange={(e) => onChange({ ...m, archived: e.target.checked })}
          />
          {t('Include archived assets')}
        </label>
      )}
      {off && (
        <p className="mt-3 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-400">
          {t('This connection is not set up yet. An administrator can do this under Settings, Integrations.')}
        </p>
      )}
      <div className="mt-4">
        <div className="label">{t('Which items count')}</div>
        <CondEditor
          value={m.filter ?? { all: [] }}
          ops={sources.ops}
          listId={listId}
          onChange={(c) => onChange({ ...m, filter: c })}
        />
      </div>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <FormRow label={t('Result')}>
          <select
            className="input w-52"
            value={m.aggregate}
            onChange={(e) => onChange({ ...m, aggregate: e.target.value })}
          >
            {sources.aggregates.map((a) => (
              <option key={a} value={a}>
                {t(
                  {
                    count: 'Number of items',
                    sum: 'Sum of a field',
                    avg: 'Average of a field',
                    min: 'Smallest value',
                    max: 'Largest value',
                    distinct: 'Number of different values',
                  }[a] ?? a,
                )}
              </option>
            ))}
          </select>
        </FormRow>
        {m.aggregate !== 'count' && (
          <FormRow label={t('Field')}>
            <input
              className="input w-52 font-mono text-xs"
              list={listId}
              value={m.field ?? ''}
              onChange={(e) => onChange({ ...m, field: e.target.value })}
            />
          </FormRow>
        )}
        {result && (
          <p className="mb-2 text-sm">
            <span className="font-semibold tabular-nums">{result.value.toLocaleString('de-CH')}</span>{' '}
            <span className="text-zinc-500">
              · {result.matched} {t('of')} {result.total} {t('items match')}
            </span>
          </p>
        )}
      </div>
      {result && result.sample.length > 0 && (
        <details className="mt-3 text-xs">
          <summary className="cursor-pointer text-zinc-500">{t('Sample of matching items and their fields')}</summary>
          <pre className="mt-2 max-h-56 overflow-auto rounded-lg bg-zinc-50 p-3 dark:bg-zinc-950">
            {JSON.stringify(result.sample.slice(0, 3), null, 2)}
          </pre>
        </details>
      )}
    </div>
  );
}

/** A number field that shows what was typed, so "99." or "-" can stand while the number is not finished. It reports the number, or nothing while there is none. */
function NumInput({ value, onChange }: { value: number | null; onChange: (n: number | null) => void }) {
  const parse = (x: string) => {
    const n = x.trim().replace(',', '.');
    return n === '' || Number.isNaN(Number(n)) ? null : Number(n);
  };
  const [text, setText] = useState(value === null ? '' : String(value));
  // A value from outside, such as a ready-made KPI, replaces the text. A value the text already stands for leaves it as typed.
  useEffect(() => {
    if (value !== parse(text)) setText(value === null ? '' : String(value));
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <input
      className="input"
      inputMode="decimal"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(parse(e.target.value));
      }}
    />
  );
}

function KpiEditor({ kpi, onClose, onSaved }: { kpi?: Kpi; onClose: () => void; onSaved: (k: Kpi) => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const sources = useQuery({ queryKey: ['kpi-sources'], queryFn: () => api<Sources>('/api/kpis/sources') });
  const [k, setK] = useState(() => ({
    name: kpi?.name ?? '',
    description: kpi?.description ?? '',
    unit: kpi?.unit ?? '',
    decimals: kpi?.decimals ?? 0,
    direction: kpi?.direction ?? 'up',
    target: kpi?.target ?? (null as number | null),
    warn: kpi?.warn ?? (null as number | null),
    frequency: kpi?.frequency ?? 'daily',
    owner_id: kpi?.owner_id ?? (null as string | null),
    pinned: kpi?.pinned ?? true,
    definition: kpi?.definition ?? ({ type: 'manual' } as Definition),
  }));
  const [raw, setRaw] = useState<string | null>(null);
  const [result, setResult] = useState<TestResult | null>(null);
  const set = (patch: Partial<typeof k>) => setK((x) => ({ ...x, ...patch }));
  const def = k.definition;
  const parsed = (): Definition => (raw !== null ? JSON.parse(raw) : def);
  const body = () => ({ ...k, definition: parsed(), frequency: parsed().type === 'manual' ? 'manual' : k.frequency });
  const save = useMutation({
    mutationFn: () =>
      api<Kpi>(kpi ? `/api/kpis/${kpi.id}` : '/api/kpis', { method: kpi ? 'PUT' : 'POST', body: body() }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['kpis'] });
      void qc.invalidateQueries({ queryKey: ['kpi'] });
      onSaved(r);
    },
    onError: toast.error,
  });
  const test = useMutation({
    mutationFn: () => api<TestResult>('/api/kpis/test', { body: { definition: parsed() } }),
    onSuccess: setResult,
    onError: (e) => {
      setResult(null);
      toast.error(e);
    },
  });
  if (!sources.data)
    return (
      <Modal wide title={t('KPI')} onClose={onClose}>
        <Spinner />
      </Modal>
    );
  const s = sources.data;
  const measures = def.type === 'computed' ? def.measures : [];
  const setMeasures = (next: Measure[]) =>
    set({
      definition: {
        type: 'computed',
        measures: next,
        formula: def.type === 'computed' ? def.formula : (next[0]?.name ?? ''),
      },
    });
  return (
    <Modal
      wide
      title={kpi ? `${t('Edit')}: ${kpi.name}` : t('New KPI')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button
            variant="primary"
            loading={save.isPending}
            disabled={!k.name.trim()}
            onClick={() => {
              try {
                save.mutate();
              } catch (e) {
                toast.error(e);
              }
            }}
          >
            {t('Save')}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {!kpi && (
          <FormRow
            label={t('Start from')}
            hint={t('A ready-made KPI fills in everything below. You can change it afterwards.')}
          >
            <select
              className="input"
              value=""
              onChange={(e) => {
                const p = s.presets.find((x) => x.key === e.target.value);
                if (p) {
                  setRaw(null);
                  setResult(null);
                  set({
                    name: L(p.name),
                    description: L(p.description),
                    unit: p.unit,
                    direction: p.direction,
                    target: p.target,
                    frequency: p.frequency,
                    definition: p.definition,
                    decimals: p.unit === '%' ? 1 : 0,
                  });
                }
              }}
            >
              <option value="">{t('An empty KPI')}</option>
              {s.presets.map((p) => (
                <option key={p.key} value={p.key}>
                  {L(p.name)}
                  {p.requires && !s[p.requires as 'm365' | 'topdesk'] ? ` (${t('connection not set up')})` : ''}
                </option>
              ))}
            </select>
          </FormRow>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <FormRow label={t('Name')} required>
              <input className="input" value={k.name} onChange={(e) => set({ name: e.target.value })} />
            </FormRow>
          </div>
          <div className="sm:col-span-2">
            <FormRow label={t('Description')}>
              <textarea
                className="input"
                rows={2}
                value={k.description}
                onChange={(e) => set({ description: e.target.value })}
              />
            </FormRow>
          </div>
          <FormRow label={t('Unit')} hint={t('For example %, days, devices')}>
            <input className="input" value={k.unit} onChange={(e) => set({ unit: e.target.value })} />
          </FormRow>
          <FormRow label={t('Decimal places')}>
            <select className="input" value={k.decimals} onChange={(e) => set({ decimals: Number(e.target.value) })}>
              {[0, 1, 2, 3].map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </FormRow>
          <FormRow label={t('Better is')}>
            <select
              className="input"
              value={k.direction}
              onChange={(e) => set({ direction: e.target.value as 'up' | 'down' })}
            >
              <option value="up">{t('a higher value')}</option>
              <option value="down">{t('a lower value')}</option>
            </select>
          </FormRow>
          <FormRow label={t('Owner')}>
            <OwnerSelect value={k.owner_id} onChange={(v) => set({ owner_id: v })} />
          </FormRow>
          <FormRow label={t('Target')}>
            <NumInput value={k.target} onChange={(n) => set({ target: n })} />
          </FormRow>
          <FormRow
            label={t('Warning from')}
            hint={t('Between this value and the target the KPI shows as close to target.')}
          >
            <NumInput value={k.warn} onChange={(n) => set({ warn: n })} />
          </FormRow>
        </div>
        <Toggle checked={k.pinned} onChange={(v) => set({ pinned: v })} label={t('Show on the dashboard')} />

        <div className="border-t pt-5">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <div className="flex rounded-lg border p-0.5 text-sm">
              {(['manual', 'computed'] as const).map((ty) => (
                <button
                  key={ty}
                  type="button"
                  onClick={() => {
                    setRaw(null);
                    setResult(null);
                    set({
                      definition:
                        ty === 'manual'
                          ? { type: 'manual' }
                          : {
                              type: 'computed',
                              formula: '100 * a / b',
                              measures: [
                                {
                                  name: 'a',
                                  source: 'records',
                                  module: 'controls',
                                  aggregate: 'count',
                                  filter: { all: [] },
                                },
                                {
                                  name: 'b',
                                  source: 'records',
                                  module: 'controls',
                                  aggregate: 'count',
                                  filter: { all: [] },
                                },
                              ],
                            },
                    });
                  }}
                  className={cx(
                    'rounded-md px-3 py-1.5',
                    def.type === ty ? 'bg-zinc-100 font-medium dark:bg-zinc-800' : 'text-zinc-500',
                  )}
                >
                  {t(ty === 'manual' ? 'Recorded by hand' : 'Computed')}
                </button>
              ))}
            </div>
            {def.type === 'computed' && (
              <FormRow label="">
                <select
                  className="input w-auto"
                  value={k.frequency === 'manual' ? 'daily' : k.frequency}
                  onChange={(e) => set({ frequency: e.target.value })}
                  aria-label={t('How often')}
                >
                  {s.frequencies
                    .filter((f) => f !== 'manual')
                    .map((f) => (
                      <option key={f} value={f}>
                        {t(f)}
                      </option>
                    ))}
                </select>
              </FormRow>
            )}
            {def.type === 'computed' && (
              <button
                type="button"
                className="ml-auto text-xs text-brand-600 underline dark:text-brand-400"
                onClick={() => {
                  if (raw === null) setRaw(JSON.stringify(def, null, 2));
                  else {
                    try {
                      set({ definition: JSON.parse(raw) });
                      setRaw(null);
                    } catch {
                      toast.error(new Error(t('This is not valid JSON.')));
                    }
                  }
                }}
              >
                {raw === null ? t('Edit as JSON') : t('Back to the form')}
              </button>
            )}
          </div>
          {def.type === 'manual' && (
            <p className="text-sm text-zinc-500">
              {t('Values are entered on the page of the KPI, or through the API and MCP.')}
            </p>
          )}
          {def.type === 'computed' && raw !== null && (
            <textarea
              className="input font-mono text-xs"
              rows={18}
              value={raw}
              onChange={(e) => setRaw(e.target.value)}
              spellCheck={false}
            />
          )}
          {def.type === 'computed' && raw === null && (
            <div className="space-y-4">
              {measures.map((m, i) => (
                <MeasureEditor
                  key={i}
                  m={m}
                  sources={s}
                  result={result?.measures[m.name]}
                  onChange={(n) => setMeasures(measures.map((x, j) => (j === i ? n : x)))}
                  onRemove={measures.length > 1 ? () => setMeasures(measures.filter((_x, j) => j !== i)) : undefined}
                />
              ))}
              <Button
                size="sm"
                icon={<Plus className="size-3.5" />}
                onClick={() =>
                  setMeasures([
                    ...measures,
                    {
                      name: 'abcdefgh'[measures.length] ?? `m${measures.length}`,
                      source: measures.at(-1)?.source ?? 'records',
                      module: measures.at(-1)?.module,
                      template: measures.at(-1)?.template,
                      path: measures.at(-1)?.path,
                      aggregate: 'count',
                      filter: { all: [] },
                    },
                  ])
                }
              >
                {t('Add measure')}
              </Button>
              <FormRow
                label={t('Formula')}
                hint={t(
                  'Use the names of the measures with + - * / and brackets. Functions: pct(a, b), round(x, places), min, max, abs.',
                )}
              >
                <input
                  className="input font-mono"
                  value={def.formula}
                  onChange={(e) => set({ definition: { ...def, formula: e.target.value } })}
                />
              </FormRow>
            </div>
          )}
          {def.type === 'computed' && (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                icon={<FlaskConical className="size-4" />}
                loading={test.isPending}
                onClick={() => {
                  try {
                    parsed();
                    test.mutate();
                  } catch {
                    toast.error(new Error(t('This is not valid JSON.')));
                  }
                }}
              >
                {t('Try it')}
              </Button>
              {result && (
                <span className="text-sm">
                  {t('Result')}: <span className="text-lg font-semibold tabular-nums">{kpiValue(k, result.value)}</span>
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
