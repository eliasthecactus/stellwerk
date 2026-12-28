// The maturity bar of a framework, as the dashboard and the framework pages show it. Apart from the framework pages, so
// that those are only loaded when opened.
import { t } from '../i18n';
import { cx } from './ui';

export const num = (v: number | null | undefined, d = 1) =>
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
