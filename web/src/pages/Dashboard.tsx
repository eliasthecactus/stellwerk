import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Plus } from 'lucide-react';
import { api } from '../api';
import { L, t, fmtDate, fmtDateTime } from '../i18n';
import { can, useApp } from '../app-context';
import { Button, Card, PageHeader, Spinner, cx } from '../components/ui';
import { StatusBadge } from '../components/fields';
import { CreateRecordModal } from './ModuleList';

type Cell = { l: number; i: number; n: number };

// Cell tone follows the risk score, so position and colour say the same thing. The count is always printed.
const tone = (score: number) => (score >= 15 ? 'bg-red-500/85 text-white' : score >= 10 ? 'bg-orange-400/85 text-white' : score >= 5 ? 'bg-amber-300/80 text-amber-950' : 'bg-emerald-300/70 text-emerald-950');

function Matrix({ cells, kind }: { cells: Cell[]; kind: 'inherent' | 'residual' }) {
  const at = (l: number, i: number) => cells.find((c) => c.l === l && c.i === i)?.n ?? 0;
  const filter = kind === 'inherent' ? ['likelihood', 'impact'] : ['residual_likelihood', 'residual_impact'];
  return (
    <div className="flex gap-2">
      <div className="flex items-center"><span className="-rotate-90 text-[11px] font-medium whitespace-nowrap text-zinc-500">{t('Likelihood')} →</span></div>
      <div className="flex-1">
        <div className="grid grid-cols-5 gap-1">
          {[5, 4, 3, 2, 1].flatMap((l) => [1, 2, 3, 4, 5].map((i) => {
            const n = at(l, i);
            return (
              <Link key={`${l}-${i}`} to={`/m/risks?open=1&f.${filter[0]}=${l}&f.${filter[1]}=${i}`} title={`${t('Likelihood')} ${l} × ${t('Impact')} ${i} = ${l * i}: ${n}`}
                className={cx('flex aspect-[1.6] items-center justify-center rounded-md text-sm font-semibold tabular-nums transition hover:ring-2 hover:ring-brand-500', tone(l * i), n === 0 && 'opacity-35')}>
                {n || ''}
              </Link>
            );
          }))}
        </div>
        <div className="mt-1.5 text-center text-[11px] font-medium text-zinc-500">{t('Impact')} →</div>
      </div>
    </div>
  );
}

function Bar({ label, value, max, total, color }: { label: string; value: number; max: number; total?: number; color: string }) {
  return (
    <div className="flex items-center gap-3 text-sm" title={`${label}: ${value}`}>
      <span className="w-32 shrink-0 truncate text-zinc-600 dark:text-zinc-400">{label}</span>
      <div className="h-2.5 flex-1 rounded-full bg-zinc-100 dark:bg-zinc-800"><div className={cx('h-full rounded-full', color)} style={{ width: `${max ? Math.max((value / max) * 100, value ? 2 : 0) : 0}%` }} /></div>
      <span className="w-14 shrink-0 text-right tabular-nums">{value}{total ? <span className="text-zinc-400"> / {total}</span> : null}</span>
    </div>
  );
}

const BAR: Record<string, string> = { gray: 'bg-zinc-400', slate: 'bg-slate-400', green: 'bg-emerald-500', blue: 'bg-sky-500', amber: 'bg-amber-500', orange: 'bg-orange-500', red: 'bg-red-500', purple: 'bg-violet-500' };

export function Dashboard() {
  const { me, meta } = useApp();
  const { data } = useQuery({ queryKey: ['dashboard'], queryFn: () => api<any>('/api/dashboard') });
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

  return (
    <>
      <PageHeader title={t('Dashboard')} subtitle={`${t('Welcome back')}, ${me.name.split(' ')[0]}.`}
        actions={incidents && can(me, 'incidents.create') ? <Button variant="primary" icon={<AlertTriangle className="size-4" />} onClick={() => setReport(true)}>{t('Report an incident')}</Button> : null} />
      {report && incidents && <CreateRecordModal mod={incidents} onClose={() => setReport(false)} />}

      {data.counts.length > 0 && (
        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
          {data.counts.filter((c: any) => c.module !== 'controls').slice(0, 10).map((c: any) => (
            <Link key={c.module} to={`/m/${c.module}`} className="card p-4 transition hover:border-brand-300 hover:shadow-sm dark:hover:border-brand-700">
              <div className="text-xs font-medium text-zinc-500">{L(mod(c.module).labelPlural)}</div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="text-2xl font-semibold tabular-nums">{c.open}</span>
                <span className="text-xs text-zinc-500">{t('Open').toLowerCase()} · {c.total} {t('Total').toLowerCase()}</span>
              </div>
            </Link>
          ))}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {count('risks') && (
          <Card title={t('Risk matrix')} actions={
            <div className="flex rounded-lg border p-0.5 text-xs">
              {(['inherent', 'residual'] as const).map((k) => <button key={k} onClick={() => setKind(k)} className={cx('rounded-md px-2.5 py-1', kind === k ? 'bg-zinc-100 font-medium dark:bg-zinc-800' : 'text-zinc-500')}>{t(k === 'inherent' ? 'Inherent' : 'Residual')}</button>)}
            </div>}>
            <Matrix cells={kind === 'inherent' ? data.matrix : data.residual} kind={kind} />
          </Card>
        )}
        {controls && (
          <Card title={t('Control implementation')} actions={<Link className="text-xs text-brand-600 hover:underline dark:text-brand-400" to="/m/controls">{L(mod('controls').labelPlural)}</Link>}>
            <div className="mb-4 flex items-baseline gap-2">
              <span className="text-3xl font-semibold tabular-nums">{controls.total ? Math.round(((controls.byStatus.implemented || 0) / Math.max(1, controls.total - (controls.byStatus.not_applicable || 0))) * 100) : 0}%</span>
              <span className="text-sm text-zinc-500">{L(mod('controls').statuses.find((s) => s.value === 'implemented')!.label).toLowerCase()}</span>
            </div>
            <div className="space-y-2.5">
              {mod('controls').statuses.map((s) => <Bar key={s.value} label={L(s.label)} value={controls.byStatus[s.value] || 0} max={controls.total} color={BAR[s.color || 'gray']} />)}
            </div>
          </Card>
        )}
        {count('incidents') && (
          <Card title={t('Open incidents by severity')}>
            {data.incidentsBySeverity.length === 0 ? <p className="text-sm text-zinc-500">{t('No open incidents.')}</p> : (
              <div className="space-y-2.5">
                {severity!.options!.slice().reverse().map((o) => {
                  const n = data.incidentsBySeverity.find((x: any) => x.severity === o.value)?.n || 0;
                  return <Bar key={o.value} label={L(o.label)} value={n} max={Math.max(...data.incidentsBySeverity.map((x: any) => x.n))} color={BAR[o.color || 'gray']} />;
                })}
              </div>
            )}
            {months.length > 0 && (
              <div className="mt-6">
                <div className="mb-2 text-xs font-medium text-zinc-500">{t('Incidents per month')}</div>
                <div className="flex h-24 items-end gap-1.5">
                  {months.map((m) => (
                    <div key={m.month} className="flex flex-1 flex-col items-center gap-1" title={`${m.month}: ${m.n}`}>
                      <span className="text-[11px] text-zinc-500 tabular-nums">{m.n}</span>
                      <div className="w-full max-w-8 rounded-t bg-brand-500" style={{ height: `${(m.n / maxMonth) * 56 + 2}px` }} />
                      <span className="text-[10px] text-zinc-400 tabular-nums">{m.month.slice(5)}/{m.month.slice(2, 4)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Card>
        )}
        <Card title={t('Due and overdue')} pad={false}>
          {data.due.length === 0 ? <p className="p-5 text-sm text-zinc-500">{t('Nothing due in the next 30 days.')}</p> : (
            <ul className="max-h-80 divide-y overflow-y-auto">
              {data.due.map((d: any) => (
                <li key={d.id + d.field}>
                  <Link to={`/m/${d.module}/${d.id}`} className="flex items-center gap-3 px-5 py-2.5 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                    <span className="w-20 shrink-0 font-mono text-xs text-zinc-500">{d.ref}</span>
                    <span className="flex-1 truncate">{d.title}</span>
                    <span className={cx('shrink-0 text-xs tabular-nums', d.overdue ? 'font-medium text-red-600 dark:text-red-400' : 'text-zinc-500')}>{fmtDate(d.date)}{d.overdue ? ` · ${t('overdue')}` : ''}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {data.recent.length > 0 && (
          <Card title={t('Recent activity')} pad={false} className="lg:col-span-2">
            <ul className="divide-y">
              {data.recent.map((a: any) => (
                <li key={a.seq} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                  <span className="w-36 shrink-0 text-xs text-zinc-500 tabular-nums">{fmtDateTime(a.ts)}</span>
                  <span className="w-40 shrink-0 truncate font-medium">{a.actor}</span>
                  <span className="w-36 shrink-0 font-mono text-xs text-zinc-500">{a.action}</span>
                  <span className="flex-1 truncate text-zinc-600 dark:text-zinc-400">{a.summary}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      {data.counts.length === 0 && (
        <Card><p className="text-sm text-zinc-500">{t('Report an incident')}: <button className="text-brand-600 underline" onClick={() => setReport(true)}><Plus className="inline size-3.5" /> {t('New')}</button></p></Card>
      )}
    </>
  );
}

export { StatusBadge };
