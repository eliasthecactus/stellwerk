// A KPI as a tile, as the dashboard and the list of KPIs show it. Apart from the KPI pages, so that those are only
// loaded when opened.
import { Link } from 'react-router';
import { t } from '../i18n';
import { Badge } from './ui';
import type { Kpi } from '../pages/Kpis';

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
          <div className="text-xs text-zinc-500 dark:text-zinc-400">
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
