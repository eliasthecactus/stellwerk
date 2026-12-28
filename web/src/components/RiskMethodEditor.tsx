import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import type { ImpactDimension, RiskBand, RiskMeta, RiskMethod, ScaleKey, ScaleLevel } from '../../../server/src/shared';
import { api } from '../api';
import { getLocale, t } from '../i18n';
import { BAND_COLORS, TONES, bandOf } from '../scales';
import { Button, Card, FormRow, ask, cx, useToast } from './ui';

type Lang = 'en' | 'de';
type Txt = { en: string; de: string };
type Draft = { method: RiskMethod; protection: ScaleLevel[] };
type Usage = Record<ScaleKey, Record<string, number>>;
const SIZES: Record<ScaleKey, [number, number]> = { likelihood: [3, 6], impact: [3, 6], protection: [3, 5] };
const blank = (): Txt => ({ en: '', de: '' });

/** A first guess for the new value of each old one: the same position on the new scale, rounded. */
export const proposeMapping = (from: number, to: number): number[] =>
  Array.from({ length: from }, (_x, i) =>
    from === 1 ? 1 : Math.max(1, Math.min(to, Math.round(1 + (i * (to - 1)) / (from - 1)))),
  );

/** The criteria of one dimension after impact levels were added or removed. The levels still carry their old number, so each keeps the text it had and only a new level starts blank. */
export const carryCriteria = (old: Txt[], levels: ScaleLevel[], before: number): Txt[] =>
  levels.map((l) => (l.value <= before ? (old[l.value - 1] ?? blank()) : blank()));

/**
 * The risk criteria (ISO/IEC 27001 6.1.2 a) on one card: levels of likelihood, impact and protection needs with their
 * meaning, what an impact level means per dimension, and how scores are banded. Texts are edited in one language
 * at a time. When a scale gets another number of levels while records are rated on it, the card asks what each old
 * value becomes before it saves.
 */
export function RiskMethodEditor({ onSaved }: { onSaved: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useQuery({
    queryKey: ['risk-method'],
    queryFn: () => api<RiskMeta & { usage: Usage }>('/api/admin/risk-method'),
  });
  const [d, setD] = useState<Draft | null>(null);
  const [lang, setLang] = useState<Lang>(getLocale() === 'de' ? 'de' : 'en');
  const [mapping, setMapping] = useState<Partial<Record<ScaleKey, number[]>>>({});
  useEffect(() => {
    if (data && !d) setD({ method: strip(data), protection: data.protection });
  }, [data, d]);
  const save = useMutation({
    mutationFn: (body: object) =>
      api<RiskMeta & { changed: number; revoked: number }>('/api/admin/risk-method', { method: 'PUT', body }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['meta'] });
      void qc.invalidateQueries({ queryKey: ['risk-method'] });
      onSaved();
      setD({ method: strip(r), protection: r.protection });
      setMapping({});
      toast.ok(
        r.changed
          ? `${t('Risk method saved')}: ${r.changed} ${t('ratings changed')}${r.revoked ? `, ${r.revoked} ${t('acceptances revoked')}` : ''}`
          : t('Risk method saved'),
      );
    },
    onError: toast.error,
  });
  if (!data || !d) return null;
  const m = d.method;
  const sizeOf = (k: ScaleKey, x: Draft) => (k === 'protection' ? x.protection.length : x.method[k].length);
  const before: Draft = { method: data, protection: data.protection };
  // Scales whose number of levels changes while records are rated on them need a mapping.
  const remap = (['likelihood', 'impact', 'protection'] as ScaleKey[]).filter(
    (k) => sizeOf(k, before) !== sizeOf(k, d) && Object.keys(data.usage[k]).length > 0,
  );
  const mapFor = (k: ScaleKey) => mapping[k] ?? proposeMapping(sizeOf(k, before), sizeOf(k, d));
  const max = m.likelihood.length * m.impact.length;
  const dirty = JSON.stringify(d) !== JSON.stringify({ method: strip(data), protection: data.protection });
  const setM = (patch: Partial<RiskMethod>) => setD({ ...d, method: { ...m, ...patch } });
  const setScale = (k: ScaleKey, levels: ScaleLevel[]) => {
    const v = levels.map((l, i) => ({ ...l, value: i + 1 }));
    if (k === 'protection') setD({ ...d, protection: v });
    else if (k === 'impact')
      setM({
        impact: v,
        dimensions: m.dimensions.map((x) => ({ ...x, levels: carryCriteria(x.levels, levels, m.impact.length) })),
      });
    else setM({ likelihood: v });
  };
  const submit = async () => {
    const touched = remap.reduce((n, k) => n + Object.values(data.usage[k]).reduce((a, b) => a + b, 0), 0);
    if (
      remap.length &&
      !(await ask({
        title: t('Change the scales?'),
        body: `${touched} ${t('ratings are set to their new values and the scores are computed again.')}${remap.some((k) => k !== 'protection') ? ` ${t('Formal risk acceptances were given on the old scale: they are revoked, and the gap check names the risks above the appetite again.')}` : ''}`,
        action: t('Change'),
      }))
    )
      return;
    save.mutate({
      method: m,
      protection: d.protection,
      mapping: Object.fromEntries(remap.map((k) => [k, mapFor(k)])),
      appetite: data.appetite > max ? 0 : undefined,
    });
  };
  return (
    <Card
      title={t('Risk method')}
      actions={
        <div className="flex items-center gap-1 text-xs">
          {(['en', 'de'] as Lang[]).map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => setLang(l)}
              className={cx(
                'rounded px-2 py-1',
                lang === l ? 'bg-zinc-200 font-medium dark:bg-zinc-700' : 'text-zinc-500 dark:text-zinc-400',
              )}
            >
              {l === 'en' ? 'English' : 'Deutsch'}
            </button>
          ))}
        </div>
      }
    >
      <div className="space-y-6">
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {t(
            'The criteria every risk is rated against (ISO/IEC 27001 6.1.2). The score is likelihood times impact. The names and meanings appear when people rate, and in the report module "Risk method".',
          )}
        </p>
        <div className="grid gap-6 lg:grid-cols-2">
          <Levels
            title={t('Likelihood')}
            k="likelihood"
            levels={m.likelihood}
            lang={lang}
            onChange={(v) => setScale('likelihood', v)}
          />
          <Levels
            title={t('Impact')}
            k="impact"
            levels={m.impact}
            lang={lang}
            onChange={(v) => setScale('impact', v)}
          />
        </div>
        <Dimensions dims={m.dimensions} impact={m.impact} lang={lang} onChange={(dimensions) => setM({ dimensions })} />
        <div className="grid gap-6 lg:grid-cols-2">
          <Bands
            bands={m.bands}
            high={m.high}
            max={max}
            lang={lang}
            onChange={(bands) => setM({ bands })}
            onHigh={(high) => setM({ high })}
          />
          <div>
            <div className="label mb-2">{t('Preview')}</div>
            <Preview method={m} lang={lang} />
          </div>
        </div>
        <div className="border-t pt-5">
          <Levels
            title={t('Protection needs of assets')}
            k="protection"
            levels={d.protection}
            lang={lang}
            onChange={(v) => setScale('protection', v)}
          />
        </div>
        {remap.map((k) => (
          <div
            key={k}
            className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200"
          >
            <p className="mb-2 font-medium">
              {t(k === 'likelihood' ? 'Likelihood' : k === 'impact' ? 'Impact' : 'Protection needs of assets')}:{' '}
              {sizeOf(k, before)} → {sizeOf(k, d)} {t('levels. Which new value does each old one become?')}
            </p>
            <div className="flex flex-wrap gap-3">
              {mapFor(k).map((to, i) => (
                <label key={i} className="flex items-center gap-1.5">
                  <span className="tabular-nums">{i + 1}</span>
                  <span className="text-xs opacity-70">({data.usage[k][String(i + 1)] ?? 0})</span> →
                  <select
                    className="input w-auto py-1"
                    value={to}
                    onChange={(e) => {
                      const next = [...mapFor(k)];
                      next[i] = Number(e.target.value);
                      setMapping({ ...mapping, [k]: next });
                    }}
                  >
                    {Array.from({ length: sizeOf(k, d) }, (_x, j) => (
                      <option key={j} value={j + 1}>
                        {j + 1}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </div>
        ))}
        <div className="flex justify-end gap-2">
          <Button
            disabled={!dirty}
            onClick={() => {
              setD({ method: strip(data), protection: data.protection });
              setMapping({});
            }}
          >
            {t('Discard')}
          </Button>
          <Button variant="primary" disabled={!dirty} loading={save.isPending} onClick={() => void submit()}>
            {t('Save risk method')}
          </Button>
        </div>
      </div>
    </Card>
  );
}

const strip = (r: RiskMeta | RiskMethod): RiskMethod => ({
  likelihood: r.likelihood,
  impact: r.impact,
  dimensions: r.dimensions,
  bands: r.bands,
  high: r.high,
});

/** `label` names a field that has no placeholder, a cell of a table for example, for a screen reader. */
function TextIn({
  value,
  lang,
  onChange,
  placeholder,
  label = placeholder,
  area,
}: {
  value: Txt;
  lang: Lang;
  onChange: (v: Txt) => void;
  placeholder?: string;
  label?: string;
  area?: boolean;
}) {
  const other = value[lang === 'en' ? 'de' : 'en'];
  const p = value[lang] ? placeholder : other || placeholder;
  return area ? (
    <textarea
      className="input min-h-0 py-1 text-xs"
      rows={2}
      aria-label={label}
      value={value[lang]}
      placeholder={p}
      onChange={(e) => onChange({ ...value, [lang]: e.target.value })}
    />
  ) : (
    <input
      className="input py-1"
      aria-label={label}
      value={value[lang]}
      placeholder={p}
      onChange={(e) => onChange({ ...value, [lang]: e.target.value })}
    />
  );
}

function Levels({
  title,
  k,
  levels,
  lang,
  onChange,
}: {
  title: string;
  k: ScaleKey;
  levels: ScaleLevel[];
  lang: Lang;
  onChange: (v: ScaleLevel[]) => void;
}) {
  const [min, max] = SIZES[k];
  const put = (i: number, patch: Partial<ScaleLevel>) =>
    onChange(levels.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="label mb-0">{title}</span>
        <span className="flex gap-1">
          <Button
            size="sm"
            variant="ghost"
            icon={<Plus className="size-3.5" />}
            disabled={levels.length >= max}
            onClick={() => onChange([...levels, { value: levels.length + 1, label: blank(), description: blank() }])}
          >
            {t('Level')}
          </Button>
        </span>
      </div>
      <ul className="space-y-2">
        {levels.map((l, i) => (
          <li key={i} className="flex items-start gap-2">
            <span className="w-5 pt-1.5 text-right text-sm font-semibold tabular-nums">{i + 1}</span>
            <div className="grid flex-1 gap-1">
              <TextIn value={l.label} lang={lang} placeholder={t('Name')} onChange={(label) => put(i, { label })} />
              <TextIn
                area
                value={l.description}
                lang={lang}
                placeholder={t('What it means')}
                onChange={(description) => put(i, { description })}
              />
            </div>
            <button
              type="button"
              className="pt-1.5 text-zinc-400 hover:text-red-600 disabled:opacity-30"
              title={t('Remove')}
              aria-label={t('Remove')}
              disabled={levels.length <= min}
              onClick={() => onChange(levels.filter((_x, j) => j !== i))}
            >
              <Trash2 className="size-4" />
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
        {min} {t('to')} {max} {t('levels, from lowest to highest.')}
      </p>
    </div>
  );
}

function Dimensions({
  dims,
  impact,
  lang,
  onChange,
}: {
  dims: ImpactDimension[];
  impact: ScaleLevel[];
  lang: Lang;
  onChange: (v: ImpactDimension[]) => void;
}) {
  const put = (i: number, patch: Partial<ImpactDimension>) =>
    onChange(dims.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="label mb-0">{t('What an impact means')}</span>
        <Button
          size="sm"
          variant="ghost"
          icon={<Plus className="size-3.5" />}
          disabled={dims.length >= 8}
          onClick={() => onChange([...dims, { key: '', label: blank(), levels: impact.map(blank) }])}
        >
          {t('Dimension')}
        </Button>
      </div>
      <p className="mb-2 text-xs text-zinc-500 dark:text-zinc-400">
        {t(
          'Shown below the impact when people rate: what each level means for money, operations and so on. A risk keeps one impact value.',
        )}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr>
              <th className="w-36 pb-1 text-left text-xs font-medium text-zinc-500 dark:text-zinc-400">
                {t('Dimension')}
              </th>
              {impact.map((l) => (
                <th key={l.value} className="pb-1 text-left text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  {l.value} {l.label[lang] || l.label.en}
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {dims.map((x, i) => (
              <tr key={i} className="align-top">
                <td className="pr-1 pb-1">
                  <TextIn value={x.label} lang={lang} placeholder={t('Name')} onChange={(label) => put(i, { label })} />
                </td>
                {impact.map((l, j) => (
                  <td key={j} className="pr-1 pb-1">
                    <TextIn
                      area
                      label={`${x.label[lang] || x.label.en}: ${l.value} ${l.label[lang] || l.label.en}`}
                      value={x.levels[j] ?? blank()}
                      lang={lang}
                      onChange={(v) =>
                        put(i, { levels: impact.map((_y, n) => (n === j ? v : (x.levels[n] ?? blank()))) })
                      }
                    />
                  </td>
                ))}
                <td className="pb-1">
                  <button
                    type="button"
                    className="pt-1.5 text-zinc-400 hover:text-red-600"
                    title={t('Remove')}
                    aria-label={t('Remove')}
                    onClick={() => onChange(dims.filter((_y, n) => n !== i))}
                  >
                    <Trash2 className="size-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Bands({
  bands,
  high,
  max,
  lang,
  onChange,
  onHigh,
}: {
  bands: RiskBand[];
  high: number;
  max: number;
  lang: Lang;
  onChange: (v: RiskBand[]) => void;
  onHigh: (v: number) => void;
}) {
  const put = (i: number, patch: Partial<RiskBand>) =>
    onChange(bands.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="label mb-0">{t('Score bands')}</span>
        <Button
          size="sm"
          variant="ghost"
          icon={<Plus className="size-3.5" />}
          disabled={bands.length >= 6}
          onClick={() =>
            onChange([...bands, { min: Math.min(max, (bands.at(-1)?.min ?? 0) + 1), label: blank(), color: 'purple' }])
          }
        >
          {t('Band')}
        </Button>
      </div>
      <ul className="space-y-2">
        {bands.map((b, i) => (
          <li key={i} className="flex items-center gap-2">
            <span className="text-xs text-zinc-500 dark:text-zinc-400">{t('from')}</span>
            <input
              className="input w-16 py-1"
              type="number"
              min={1}
              max={max}
              disabled={i === 0}
              value={b.min}
              onChange={(e) => put(i, { min: Number(e.target.value) })}
              aria-label={t('Lowest score of the band')}
            />
            <div className="flex-1">
              <TextIn value={b.label} lang={lang} placeholder={t('Name')} onChange={(label) => put(i, { label })} />
            </div>
            <select
              className={cx('input w-28 py-1')}
              value={b.color}
              onChange={(e) => put(i, { color: e.target.value as RiskBand['color'] })}
              aria-label={t('Colour')}
            >
              {BAND_COLORS.map((c) => (
                <option key={c} value={c}>
                  {t(c)}
                </option>
              ))}
            </select>
            <span className={cx('size-5 shrink-0 rounded', TONES[b.color].cell)} />
            <button
              type="button"
              className="text-zinc-400 hover:text-red-600 disabled:opacity-30"
              title={t('Remove')}
              aria-label={t('Remove')}
              disabled={i === 0 || bands.length <= 2}
              onClick={() => onChange(bands.filter((_x, j) => j !== i))}
            >
              <Trash2 className="size-4" />
            </button>
          </li>
        ))}
      </ul>
      <FormRow
        label={t('A risk counts as high from score')}
        hint={t(
          'Used by the gap check (high risk without a residual rating, high risk accepted) and the report figure "High risks".',
        )}
      >
        <input
          className="input w-20"
          type="number"
          min={1}
          max={max}
          value={high}
          onChange={(e) => onHigh(Number(e.target.value))}
        />
      </FormRow>
    </div>
  );
}

/** The heat map as it will look, with the score in each cell. */
function Preview({ method, lang }: { method: RiskMethod; lang: Lang }) {
  const bands = useMemo(() => [...method.bands].sort((a, b) => a.min - b.min), [method.bands]);
  return (
    <div>
      <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${method.impact.length}, minmax(0, 1fr))` }}>
        {[...method.likelihood].reverse().flatMap((l) =>
          method.impact.map((i) => (
            <div
              key={`${l.value}-${i.value}`}
              title={`${l.label[lang] || l.label.en} × ${i.label[lang] || i.label.en}`}
              className={cx(
                'flex aspect-[1.6] items-center justify-center rounded-md text-xs font-semibold tabular-nums',
                TONES[bandOf(l.value * i.value, bands)?.color ?? 'green'].cell,
              )}
            >
              {l.value * i.value}
            </div>
          )),
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-2 text-xs">
        {bands.map((b) => (
          <span key={b.min} className="inline-flex items-center gap-1">
            <span className={cx('size-3 rounded-sm', TONES[b.color].cell)} />
            {b.label[lang] || b.label.en || '…'}
          </span>
        ))}
      </div>
    </div>
  );
}
