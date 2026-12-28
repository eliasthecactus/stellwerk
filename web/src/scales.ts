import { useContext } from 'react';
import type { RiskBand, RiskMeta, RiskMethod, ScaleLevel } from '../../server/src/shared';
import { AppCtx } from './app-context';
import type { Field } from './api';

/**
 * Colours of the score bands: cells of heat maps, badges, and the fills and ink of reports. The number in a cell has a
 * contrast of at least 4.5 to 1 in the light and in the dark theme.
 */
export const TONES: Record<RiskBand['color'], { cell: string; badge: string; fill: string; ink: string }> = {
  green: { cell: 'bg-emerald-300/70 text-emerald-950', badge: 'green', fill: '#bbf7d0', ink: '#166534' },
  amber: { cell: 'bg-amber-300/80 text-amber-950', badge: 'amber', fill: '#fef08a', ink: '#854d0e' },
  orange: { cell: 'bg-orange-400/85 text-orange-950', badge: 'orange', fill: '#fed7aa', ink: '#9a3412' },
  red: { cell: 'bg-red-600 text-white', badge: 'red', fill: '#fecaca', ink: '#991b1b' },
  purple: { cell: 'bg-violet-600/85 text-white', badge: 'purple', fill: '#e9d5ff', ink: '#6b21a8' },
};
export const BAND_COLORS = Object.keys(TONES) as RiskBand['color'][];

const n = (k: number): ScaleLevel[] =>
  Array.from({ length: k }, (_x, i) => ({
    value: i + 1,
    label: { en: String(i + 1), de: String(i + 1) },
    description: { en: '', de: '' },
  }));
const band = (min: number, en: string, de: string, color: RiskBand['color']): RiskBand => ({
  min,
  label: { en, de },
  color,
});

/** Before 0.29 the dashboard and the reports banded scores differently. A report published then keeps its colours. */
export const LEGACY_REPORT_SCALE: RiskMethod = {
  likelihood: n(5),
  impact: n(5),
  dimensions: [],
  high: 15,
  bands: [
    band(1, 'Low', 'Tief', 'green'),
    band(4, 'Moderate', 'Mässig', 'amber'),
    band(8, 'Significant', 'Erheblich', 'orange'),
    band(15, 'High', 'Hoch', 'red'),
  ],
};
const FALLBACK: RiskMeta = {
  likelihood: n(5),
  impact: n(5),
  dimensions: [],
  high: 15,
  protection: n(5),
  appetite: 0,
  max: 25,
  bands: [
    band(1, 'Low', 'Tief', 'green'),
    band(5, 'Moderate', 'Mässig', 'amber'),
    band(10, 'Significant', 'Erheblich', 'orange'),
    band(15, 'High', 'Hoch', 'red'),
  ],
};

/** The band a score falls in: the last one whose start it reaches. */
export function bandOf(score: number | null | undefined, bands: RiskBand[]): RiskBand | null {
  if (!score) return null;
  let out = bands[0] ?? null;
  for (const b of bands) if (score >= b.min) out = b;
  return out;
}

/** The risk method of this installation. Outside the signed-in app (or before it loaded) the defaults. */
export function useRiskMethod(): RiskMeta {
  return useContext(AppCtx)?.meta.risk ?? FALLBACK;
}

/** The levels of a rating field: its scale, or 1 to 5. */
export const levelsOf = (field: Pick<Field, 'scale'>, risk: RiskMeta): ScaleLevel[] =>
  field.scale ? (field.scale === 'protection' ? risk.protection : risk[field.scale]) : n(5);
