import { useState } from 'react';
import { TONES, bandOf, useRiskMethod } from '../scales';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, ChevronRight } from 'lucide-react';
import { api } from '../api';
import { L, t, fmtDate, fmtDateTime } from '../i18n';
import { can, useApp } from '../app-context';
import { Badge, Button, Card, Empty, PageHeader, Spinner, cx } from '../components/ui';
import { StatusBadge } from '../components/fields';
import { CreateRecordModal } from './ModuleList';
import { MaturityBar } from '../components/MaturityBar';
import type { FrameworkBrief } from './Frameworks';
import { KpiTile } from '../components/KpiTile';
import type { Kpi } from './Kpis';
import { Progress } from '../components/AcknowledgementCampaigns';
import type { Campaign } from './Acknowledgements';
import { ASSURANCE, SEVERITY } from '../components/RecordExtras';
import { DEADLINE_STATE, timeLeft } from '../components/RecordPanels';
import { VulnerabilityDashboardCard } from '../components/VulnerabilityPanels';
import { VERDICT } from '../components/ContinuityPanels';

type Overview = {
  assurance: { counts: Record<string, number>; applicable: number; testsDue: any[]; attention: any[] } | null;
  frameworks: FrameworkBrief[];
  kpis: Kpi[];
  campaigns: Campaign[];
  gaps: { counts: Record<string, number>; total: number };
  mine: number;
  approvals?: number;
};

type Cell = { l: number; i: number; n: number };

function Matrix({ cells, kind }: { cells: Cell[]; kind: 'inherent' | 'residual' }) {
  const risk = useRiskMethod();
  // Cell tone follows the band of the score, so position and colour say the same thing. The count is always printed.
  const tone = (score: number) => TONES[bandOf(score, risk.bands)?.color ?? 'green'].cell;
  const ls = [...risk.likelihood].reverse(),
    is = risk.impact;
  const at = (l: number, i: number) => cells.find((c) => c.l === l && c.i === i)?.n ?? 0;
  const filter = kind === 'inherent' ? ['likelihood', 'impact'] : ['residual_likelihood', 'residual_impact'];
  return (
    <div className="flex gap-2">
      <div className="flex items-center">
        <span className="-rotate-90 text-[11px] font-medium whitespace-nowrap text-zinc-500 dark:text-zinc-400">
          {t('Likelihood')} →
        </span>
      </div>
      <div className="flex-1">
        <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${is.length}, minmax(0, 1fr))` }}>
          {ls.flatMap(({ value: l, label: ll }) =>
            is.map(({ value: i, label: il }) => {
              const n = at(l, i);
              return (
                <Link
                  key={`${l}-${i}`}
                  to={`/m/risks?open=1&f.${filter[0]}=${l}&f.${filter[1]}=${i}`}
                  title={`${t('Likelihood')} ${l} (${L(ll)}) × ${t('Impact')} ${i} (${L(il)}) = ${l * i}: ${n}`}
                  className={cx(
                    'flex aspect-[1.6] items-center justify-center rounded-md text-sm font-semibold tabular-nums transition hover:ring-2 hover:ring-brand-500',
                    tone(l * i),
                    n === 0 && 'opacity-35',
                  )}
                >
                  {n || ''}
                </Link>
              );
            }),
          )}
        </div>
        <div className="mt-1.5 text-center text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
          {t('Impact')} →
        </div>
      </div>
    </div>
  );
}

function Bar({
  label,
  value,
  max,
  total,
  color,
}: {
  label: string;
  value: number;
  max: number;
  total?: number;
  color: string;
}) {
  return (
    <div className="flex items-center gap-3 text-sm" title={`${label}: ${value}`}>
      <span className="w-32 shrink-0 truncate text-zinc-600 dark:text-zinc-400">{label}</span>
      <div className="h-2.5 flex-1 rounded-full bg-zinc-100 dark:bg-zinc-800">
        <div
          className={cx('h-full rounded-full', color)}
          style={{ width: `${max ? Math.max((value / max) * 100, value ? 2 : 0) : 0}%` }}
        />
      </div>
      <span className="w-14 shrink-0 text-right tabular-nums">
        {value}
        {total ? <span className="text-zinc-500 dark:text-zinc-400"> / {total}</span> : null}
      </span>
    </div>
  );
}

const BAR: Record<string, string> = {
  gray: 'bg-zinc-400',
  slate: 'bg-slate-400',
  green: 'bg-emerald-500',
  blue: 'bg-sky-500',
  amber: 'bg-amber-500',
  orange: 'bg-orange-500',
  red: 'bg-red-500',
  purple: 'bg-violet-500',
};

export function Dashboard() {
  const { me, meta } = useApp();
  const { data } = useQuery({ queryKey: ['dashboard'], queryFn: () => api<any>('/api/dashboard') });
  const overview = useQuery({ queryKey: ['overview'], queryFn: () => api<Overview>('/api/overview') });
  const [kind, setKind] = useState<'inherent' | 'residual'>('inherent');
  const [report, setReport] = useState(false);
  const incidents = meta.modules.find((m) => m.key === 'incidents');
  if (!data) return <Spinner />;
  const mod = (k: string) => meta.modules.find((m) => m.key === k)!;
  const count = (k: string) => data.counts.find((c: any) => c.module === k);
  const controls = count('controls');
  const months: { month: string; n: number }[] = data.incidentsByMonth;
  const maxMonth = Math.max(1, ...months.map((m) => m.n));
  const severity = incidents?.fields.find((f) => f.key === 'severity');
  const o = overview.data;
  const ikt =
    o?.frameworks.find((f) => f.key === 'ikt-minimalstandard') ?? o?.frameworks.find((f) => f.stats.assessed > 0);
  // What somebody should look at first, most pressing on top. Each line leads to the records behind it.
  const attention = [
    {
      n: (data.deadlines ?? []).filter((d: any) => d.state === 'overdue').length,
      label: 'Reporting deadlines that have passed',
      to: '/m/incidents?open=1',
      urgent: true,
    },
    {
      n: (data.deadlines ?? []).filter((d: any) => d.state === 'open').length,
      label: 'Reporting deadlines running',
      to: '/m/incidents?open=1',
      urgent: false,
    },
    {
      n: data.appetite?.unaccepted ?? 0,
      label: 'Risks above the appetite without acceptance',
      to: '/m/risks?open=1&sort=residual_score&order=desc',
      urgent: true,
    },
    {
      n: o?.assurance?.counts.failed ?? 0,
      label: 'Controls with a failed test',
      to: '/m/controls?f.assurance=failed',
      urgent: true,
    },
    {
      n: o?.assurance?.counts.stale ?? 0,
      label: 'Controls with expired evidence',
      to: '/m/controls?f.assurance=stale',
      urgent: false,
    },
    {
      n: o?.assurance?.testsDue.length ?? 0,
      label: 'Control tests due',
      to: '/m/controls?sort=next_test&order=asc',
      urgent: false,
    },
    {
      n: data.recovery?.not_met ?? 0,
      label: 'Critical processes whose recovery exercise missed the target',
      to: '/m/bia?f.recovery_proven=not_met',
      urgent: true,
    },
    {
      n: data.due.filter((d: any) => d.overdue).length,
      label: 'Overdue tasks, reviews and dates',
      to: '#due',
      urgent: true,
    },
    { n: o?.approvals ?? 0, label: 'Approvals waiting for you', to: '/work', urgent: false },
    { n: o?.mine ?? 0, label: 'Policies waiting for your confirmation', to: '/work', urgent: false },
    { n: o?.gaps.counts.high ?? 0, label: 'Serious gaps', to: '/gaps', urgent: false },
  ].filter((a) => a.n > 0);
  // Somebody who may read no register: an account without a role yet, or one that only reports incidents.
  const nothing = data.counts.length === 0;

  return (
    <>
      <PageHeader
        title={t('Dashboard')}
        subtitle={`${t('Welcome back')}, ${me.name}.`}
        actions={
          incidents && can(me, 'incidents.create') ? (
            <Button variant="primary" icon={<AlertTriangle className="size-4" />} onClick={() => setReport(true)}>
              {t('Report an incident')}
            </Button>
          ) : null
        }
      />
      {report && incidents && <CreateRecordModal mod={incidents} onClose={() => setReport(false)} />}

      {nothing && (
        <Card className="mb-6">
          <Empty
            title={t('You cannot read any register yet')}
            hint={t(
              'What is assigned to you personally is under My work. An administrator can give you a role or add you to a group.',
            )}
            action={
              <Link to="/work">
                <Button>{t('My work')}</Button>
              </Link>
            }
          />
        </Card>
      )}
      {(!nothing || attention.length > 0) && (
        <Card title={t('Needs attention')} pad={false} className="mb-6">
          {attention.length === 0 ? (
            <p className="flex items-center gap-2 p-5 text-sm text-zinc-500 dark:text-zinc-400">
              <CheckCircle2 className="size-4 text-emerald-500" />
              {t('Nothing needs attention right now.')}
            </p>
          ) : (
            <ul className="divide-y">
              {attention.map((a) => (
                <li key={a.label}>
                  <Link
                    to={a.to}
                    onClick={
                      a.to.startsWith('#')
                        ? (e) => {
                            e.preventDefault();
                            document.getElementById(a.to.slice(1))?.scrollIntoView({ behavior: 'smooth' });
                          }
                        : undefined
                    }
                    className="flex items-center gap-3 px-5 py-2.5 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                  >
                    <span
                      className={cx(
                        'min-w-8 rounded-md px-1.5 py-0.5 text-center text-sm font-semibold tabular-nums',
                        a.urgent
                          ? 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-400'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-400',
                      )}
                    >
                      {a.n}
                    </span>
                    <span className="flex-1">{t(a.label)}</span>
                    <ChevronRight className="size-4 text-zinc-400" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      {o && o.kpis.length > 0 && (
        <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {o.kpis.slice(0, 8).map((k) => (
            <KpiTile key={k.id} k={k} />
          ))}
        </div>
      )}
      {data.counts.length > 0 && (
        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
          {data.counts
            .filter((c: any) => c.module !== 'controls')
            .slice(0, 10)
            .map((c: any) => (
              <Link
                key={c.module}
                to={`/m/${c.module}`}
                className="card p-4 transition hover:border-brand-300 hover:shadow-sm dark:hover:border-brand-700"
              >
                <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  {L(mod(c.module).labelPlural)}
                </div>
                <div className="mt-1.5 flex items-baseline gap-2">
                  <span className="text-2xl font-semibold tabular-nums">{c.open}</span>
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">
                    {t('Open').toLowerCase()} · {c.total} {t('Total').toLowerCase()}
                  </span>
                </div>
              </Link>
            ))}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {data.recovery?.critical > 0 && (
          <Card
            title={t('Critical processes with proven recovery')}
            actions={
              <Link className="text-xs text-brand-600 hover:underline dark:text-brand-400" to="/m/bia">
                {L(mod('bia').labelPlural)}
              </Link>
            }
          >
            <div className="mb-4 flex items-baseline gap-2">
              <span className="text-3xl font-semibold tabular-nums">
                {Math.round((data.recovery.proven / data.recovery.critical) * 100)}%
              </span>
              <span className="text-sm text-zinc-500 dark:text-zinc-400">
                {data.recovery.proven} / {data.recovery.critical} {t('processes of high or critical criticality')}
              </span>
            </div>
            <div className="space-y-2.5">
              {(['proven', 'outdated', 'not_met', 'untested', 'no_plan'] as const).map((k) => (
                <Link key={k} to={`/m/bia?f.recovery_proven=${k}`} className="block hover:opacity-80">
                  <Bar
                    label={t(VERDICT[k][1])}
                    value={data.recovery[k]}
                    max={data.recovery.critical}
                    color={BAR[VERDICT[k][0]]}
                  />
                </Link>
              ))}
            </div>
          </Card>
        )}
        {o?.assurance && o.assurance.applicable > 0 && (
          <Card
            title={t('Controls proven by evidence')}
            actions={
              <Link
                className="text-xs text-brand-600 hover:underline dark:text-brand-400"
                to="/m/controls?f.assurance=proven"
              >
                {t('Show')}
              </Link>
            }
          >
            <div className="mb-4 flex items-baseline gap-2">
              <span className="text-3xl font-semibold tabular-nums">
                {Math.round((o.assurance.counts.proven / o.assurance.applicable) * 100)}%
              </span>
              <span className="text-sm text-zinc-500 dark:text-zinc-400">
                {o.assurance.counts.proven} / {o.assurance.applicable} {t('applicable controls')}
              </span>
            </div>
            <div className="space-y-2.5">
              {(['proven', 'stale', 'failed', 'missing'] as const).map((k) => (
                <Link key={k} to={`/m/controls?f.assurance=${k}`} className="block hover:opacity-80">
                  <Bar
                    label={t(ASSURANCE[k][0])}
                    value={o.assurance!.counts[k]}
                    max={o.assurance!.applicable}
                    color={BAR[ASSURANCE[k][1]]}
                  />
                </Link>
              ))}
            </div>
            {o.assurance.testsDue.length > 0 && (
              <div className="mt-5 border-t pt-4">
                <div className="mb-2 text-xs font-medium text-zinc-500 dark:text-zinc-400">{t('Tests due')}</div>
                <ul className="space-y-1.5">
                  {o.assurance.testsDue.slice(0, 5).map((c: any) => (
                    <li key={c.id}>
                      <Link
                        to={`/m/controls/${c.id}`}
                        className="flex items-center gap-2 text-sm hover:text-brand-600 dark:hover:text-brand-400"
                      >
                        <span className="min-w-0 flex-1 truncate">{c.title}</span>
                        <span
                          className={cx(
                            'shrink-0 text-xs tabular-nums',
                            c.overdue
                              ? 'font-medium text-red-600 dark:text-red-400'
                              : 'text-zinc-500 dark:text-zinc-400',
                          )}
                        >
                          {fmtDate(c.next_test)}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Card>
        )}
        {ikt && (
          <Card
            title={`${ikt.name} ${ikt.version}`}
            actions={
              <Link
                className="text-xs text-brand-600 hover:underline dark:text-brand-400"
                to={`/frameworks/${ikt.key}`}
              >
                {t('Show')}
              </Link>
            }
          >
            <div className="mb-4 flex items-baseline gap-2">
              <span className="text-3xl font-semibold tabular-nums">
                {ikt.stats.average === null ? '—' : ikt.stats.average.toFixed(1)}
              </span>
              <span className="text-sm text-zinc-500 dark:text-zinc-400">
                / {ikt.max} {t('average maturity')}
                {ikt.stats.target !== null ? ` · ${t('Target')} ${ikt.stats.target.toFixed(1)}` : ''}
              </span>
            </div>
            <div className="space-y-2.5">
              {ikt.groups.map((g) => (
                <div key={g.code} className="grid grid-cols-[minmax(0,9rem)_1fr_2.5rem] items-center gap-3 text-sm">
                  <span className="truncate text-zinc-600 dark:text-zinc-400">{L(g.title)}</span>
                  <MaturityBar value={g.stats.average} target={g.stats.target} max={ikt.max} />
                  <span className="text-right tabular-nums">
                    {g.stats.average === null ? '—' : g.stats.average.toFixed(1)}
                  </span>
                </div>
              ))}
            </div>
            <p className="mt-4 text-xs text-zinc-500 dark:text-zinc-400">
              {ikt.stats.assessed} / {ikt.stats.applicable} {t('rated')}
              {ikt.stats.belowTarget ? ` · ${ikt.stats.belowTarget} ${t('below target')}` : ''}
            </p>
          </Card>
        )}
        {o && o.gaps.total > 0 && (
          <Card
            title={t('Gaps')}
            actions={
              <Link className="text-xs text-brand-600 hover:underline dark:text-brand-400" to="/gaps">
                {t('Show')}
              </Link>
            }
          >
            <div className="grid grid-cols-3 gap-3">
              {(['high', 'medium', 'low'] as const).map((s) => {
                const S = SEVERITY[s];
                return (
                  <Link key={s} to="/gaps" className="rounded-lg border p-3 hover:border-brand-300">
                    <div className="flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                      <S.icon className={cx('size-4', S.tone)} />
                      {t(S.label)}
                    </div>
                    <div className="mt-1 text-2xl font-semibold tabular-nums">{o.gaps.counts[s]}</div>
                  </Link>
                );
              })}
            </div>
          </Card>
        )}
        {o && o.campaigns.length > 0 && (
          <Card
            title={t('Policy acknowledgements')}
            actions={
              <Link className="text-xs text-brand-600 hover:underline dark:text-brand-400" to="/acknowledgements">
                {t('Show')}
              </Link>
            }
          >
            <ul className="space-y-3">
              {o.campaigns.slice(0, 5).map((c) => (
                <li key={c.id}>
                  <Link to={`/acknowledgements/${c.id}`} className="block hover:opacity-80">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <span className="truncate">
                        {c.policy_title} <span className="text-zinc-500 dark:text-zinc-400">v{c.version}</span>
                      </span>
                      {c.overdue && (
                        <span className="shrink-0 text-xs font-medium text-red-600 dark:text-red-400">
                          {t('overdue')}
                        </span>
                      )}
                    </div>
                    <Progress c={c} className="mt-1" />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {count('risks') && (
          <Card
            title={t('Risk matrix')}
            actions={
              <div className="flex rounded-lg border p-0.5 text-xs">
                {(['inherent', 'residual'] as const).map((k) => (
                  <button
                    key={k}
                    onClick={() => setKind(k)}
                    className={cx(
                      'rounded-md px-2.5 py-1',
                      kind === k ? 'bg-zinc-100 font-medium dark:bg-zinc-800' : 'text-zinc-500 dark:text-zinc-400',
                    )}
                  >
                    {t(k === 'inherent' ? 'Inherent' : 'Residual')}
                  </button>
                ))}
              </div>
            }
          >
            <Matrix cells={kind === 'inherent' ? data.matrix : data.residual} kind={kind} />
          </Card>
        )}
        {controls && (
          <Card
            title={t('Control implementation')}
            actions={
              <Link className="text-xs text-brand-600 hover:underline dark:text-brand-400" to="/m/controls">
                {L(mod('controls').labelPlural)}
              </Link>
            }
          >
            <div className="mb-4 flex items-baseline gap-2">
              <span className="text-3xl font-semibold tabular-nums">
                {controls.total
                  ? Math.round(
                      ((controls.byStatus.implemented || 0) /
                        Math.max(1, controls.total - (controls.byStatus.not_applicable || 0))) *
                        100,
                    )
                  : 0}
                %
              </span>
              <span className="text-sm text-zinc-500 dark:text-zinc-400">
                {L(mod('controls').statuses.find((s) => s.value === 'implemented')!.label).toLowerCase()}
              </span>
            </div>
            <div className="space-y-2.5">
              {mod('controls').statuses.map((s) => (
                <Bar
                  key={s.value}
                  label={L(s.label)}
                  value={controls.byStatus[s.value] || 0}
                  max={controls.total}
                  color={BAR[s.color || 'gray']}
                />
              ))}
            </div>
          </Card>
        )}
        <VulnerabilityDashboardCard />
        {count('incidents') && (
          <Card title={t('Open incidents by severity')}>
            {data.incidentsBySeverity.length === 0 ? (
              <p className="text-sm text-zinc-500 dark:text-zinc-400">{t('No open incidents.')}</p>
            ) : (
              <div className="space-y-2.5">
                {severity!
                  .options!.slice()
                  .reverse()
                  .map((o) => {
                    const n = data.incidentsBySeverity.find((x: any) => x.severity === o.value)?.n || 0;
                    return (
                      <Bar
                        key={o.value}
                        label={L(o.label)}
                        value={n}
                        max={Math.max(...data.incidentsBySeverity.map((x: any) => x.n))}
                        color={BAR[o.color || 'gray']}
                      />
                    );
                  })}
              </div>
            )}
            {months.length > 0 && (
              <div className="mt-6">
                <div className="mb-2 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  {t('Incidents per month')}
                </div>
                <div className="flex h-24 items-end gap-1.5">
                  {months.map((m) => (
                    <div key={m.month} className="flex flex-1 flex-col items-center gap-1" title={`${m.month}: ${m.n}`}>
                      <span className="text-[11px] text-zinc-500 tabular-nums dark:text-zinc-400">{m.n}</span>
                      <div
                        className="w-full max-w-8 rounded-t bg-brand-500"
                        style={{ height: `${(m.n / maxMonth) * 56 + 2}px` }}
                      />
                      <span className="text-[10px] text-zinc-500 tabular-nums dark:text-zinc-400">
                        {m.month.slice(5)}/{m.month.slice(2, 4)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Card>
        )}
        {data.deadlines?.length > 0 && (
          <Card title={t('Reporting deadlines')} pad={false}>
            <ul className="max-h-80 divide-y overflow-y-auto">
              {data.deadlines.map((d: any) => (
                <li key={d.record.id + d.rule}>
                  <Link
                    to={`/m/incidents/${d.record.id}`}
                    className="block px-5 py-2.5 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate">
                        <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">{d.record.ref}</span>{' '}
                        {d.record.title}
                      </span>
                      <Badge color={DEADLINE_STATE[d.state as 'open'][1]}>{timeLeft(d.hoursLeft)}</Badge>
                    </div>
                    <div className="truncate text-xs text-zinc-500 dark:text-zinc-400">
                      {d.name} · {t('by')} {fmtDateTime(d.due)}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {data.appetite?.appetite > 0 && (
          <Card
            title={t('Risks above the appetite')}
            pad={false}
            actions={
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                {t('risk appetite')} {data.appetite.appetite}
              </span>
            }
          >
            {data.appetite.above.length === 0 ? (
              <p className="p-5 text-sm text-zinc-500 dark:text-zinc-400">{t('No open risk is above the appetite.')}</p>
            ) : (
              <ul className="max-h-80 divide-y overflow-y-auto">
                {data.appetite.above.map((r: any) => (
                  <li key={r.id}>
                    <Link
                      to={`/m/risks/${r.id}`}
                      className="flex items-center gap-2 px-5 py-2.5 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                    >
                      <span className="w-8 shrink-0 text-right font-semibold tabular-nums">{r.score}</span>
                      <span className="min-w-0 flex-1 truncate">
                        <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">{r.ref}</span> {r.title}
                      </span>
                      <Badge color={r.accepted ? 'green' : 'red'}>{t(r.accepted ? 'accepted' : 'not accepted')}</Badge>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
        {!nothing && (
          <div id="due" className="scroll-mt-4">
            <Card title={t('Due and overdue')} pad={false}>
              {data.due.length === 0 ? (
                <p className="p-5 text-sm text-zinc-500 dark:text-zinc-400">{t('Nothing due in the next 30 days.')}</p>
              ) : (
                <ul className="max-h-80 divide-y overflow-y-auto">
                  {data.due.map((d: any) => (
                    <li key={d.id + d.field}>
                      <Link
                        to={`/m/${d.module}/${d.id}`}
                        className="flex items-center gap-3 px-5 py-2.5 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                      >
                        <span className="w-20 shrink-0 font-mono text-xs text-zinc-500 dark:text-zinc-400">
                          {d.ref}
                        </span>
                        <span className="flex-1 truncate">{d.title}</span>
                        <span
                          className={cx(
                            'shrink-0 text-xs tabular-nums',
                            d.overdue
                              ? 'font-medium text-red-600 dark:text-red-400'
                              : 'text-zinc-500 dark:text-zinc-400',
                          )}
                        >
                          {fmtDate(d.date)}
                          {d.overdue ? ` · ${t('overdue')}` : ''}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        )}
        {data.recent.length > 0 && (
          <Card title={t('Recent activity')} pad={false} className="lg:col-span-2">
            <ul className="divide-y">
              {data.recent.map((a: any) => (
                <li key={a.seq} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                  <span className="w-36 shrink-0 text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
                    {fmtDateTime(a.ts)}
                  </span>
                  <span className="w-40 shrink-0 truncate font-medium">{a.actor}</span>
                  <span className="w-36 shrink-0 font-mono text-xs text-zinc-500 dark:text-zinc-400">{a.action}</span>
                  <span className="flex-1 truncate text-zinc-600 dark:text-zinc-400">{a.summary}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </>
  );
}

export { StatusBadge };
