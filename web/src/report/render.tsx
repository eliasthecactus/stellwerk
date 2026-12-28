/**
 * Draws report pages. Everything is positioned in fixed pixels on a page of the format's size and always in the
 * light look, so that screen, print and presentation show the same thing. Callers scale the page as a whole.
 */
import type { RiskMethod } from '../../../server/src/shared';
import { TONES } from '../scales';
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  FORMATS,
  FOOTER,
  INK,
  TYPE,
  errorOf,
  filled,
  fmtNumber,
  scaleOf,
  scoreFill,
  scoreInk,
  seriesColors,
  type AssuranceData,
  type Block,
  type BlockData,
  type Branding,
  type ChartData,
  type Definition,
  type Figure,
  type KpiLine,
  type MaturityData,
  type Rect,
  type Resolved,
  type RiskData,
  type RiskMoved,
  type RiskMovement,
  type RiskRow,
} from './model';
import {
  KPI_TILE,
  TABLE_HEAD,
  TITLE_H,
  columnWidths,
  padOf,
  paragraphsOf,
  tableOf,
  tilesPerRow,
  type Placed,
  type RPage,
  type TableModel,
} from './layout';

const tr = (lang: string, en: string, de: string) => (lang === 'de' ? de : en);
const card: CSSProperties = { background: '#fff', border: `1px solid ${INK.line}`, borderRadius: 10 };
const ellipsis: CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

// ----- charts -----

const nice = (max: number) => {
  if (max <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(max));
  const n = max / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
};
const short = (v: number) =>
  Math.abs(v) >= 1_000_000
    ? `${+(v / 1_000_000).toFixed(1)}M`
    : Math.abs(v) >= 10_000
      ? `${Math.round(v / 1000)}k`
      : String(+v.toFixed(1));

export type { ChartData };

function Legend({ items, colors, width }: { items: string[]; colors: string[]; width: number }) {
  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: '2px 12px',
        width,
        fontSize: TYPE.label,
        color: INK.soft,
        lineHeight: '16px',
      }}
    >
      {items.map((n, i) => (
        <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, maxWidth: width, ...ellipsis }}>
          <span style={{ width: 8, height: 8, borderRadius: 2, background: colors[i], flex: 'none' }} />
          {n}
        </span>
      ))}
    </div>
  );
}

export function Chart({
  kind,
  data,
  w,
  h,
  accent,
}: {
  kind: string;
  data: ChartData;
  w: number;
  h: number;
  accent: string;
}) {
  const cats = data.categories ?? [],
    series = data.series ?? [];
  if (!cats.length || !series.length)
    return (
      <Hint w={w} h={h}>
        –
      </Hint>
    );
  if (kind === 'donut') return <Donut data={data} w={w} h={h} accent={accent} />;
  const colors = seriesColors(accent, series.length);
  const legendH = series.length > 1 ? 20 : 0;
  const H = h - legendH,
    left = 34,
    bottom = 22,
    top = 8,
    right = 6;
  const pw = Math.max(10, w - left - right),
    ph = Math.max(10, H - top - bottom);
  const stacked = kind === 'stacked';
  const totals = cats.map((_c, i) => series.reduce((a, s) => a + (s.values[i] ?? 0), 0));
  const max = nice(Math.max(1e-9, ...(stacked ? totals : series.flatMap((s) => s.values.map((v) => v ?? 0)))));
  const y = (v: number) => top + ph - (v / max) * ph;
  const band = pw / cats.length;
  const every = Math.max(1, Math.ceil(cats.length / Math.max(1, Math.floor(pw / 54))));
  const maxChars = Math.max(3, Math.floor((band * every) / 6.2));
  return (
    <div style={{ width: w, height: h }}>
      <svg width={w} height={H} role="img" aria-label={series.map((s) => s.name).join(', ')}>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={left} x2={w - right} y1={y(max * f)} y2={y(max * f)} stroke={INK.line} strokeWidth={1} />
            <text x={left - 6} y={y(max * f) + 3.5} textAnchor="end" fontSize={10} fill={INK.faint}>
              {short(max * f)}
            </text>
          </g>
        ))}
        {cats.map(
          (c, i) =>
            i % every === 0 && (
              <text key={i} x={left + band * (i + 0.5)} y={H - 6} textAnchor="middle" fontSize={10} fill={INK.soft}>
                {c.length > maxChars ? c.slice(0, maxChars - 1) + '…' : c}
              </text>
            ),
        )}
        {kind === 'line'
          ? series.map((s, si) => {
              const pts = s.values
                .map((v, i) => (v === null ? null : ([left + band * (i + 0.5), y(v)] as const)))
                .filter(Boolean) as (readonly [number, number])[];
              return (
                <g key={si}>
                  <polyline
                    points={pts.map((p) => p.join(',')).join(' ')}
                    fill="none"
                    stroke={colors[si]}
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  {pts.length <= 16 &&
                    pts.map((p, i) => (
                      <circle key={i} cx={p[0]} cy={p[1]} r={3} fill="#fff" stroke={colors[si]} strokeWidth={2} />
                    ))}
                </g>
              );
            })
          : cats.map((_c, i) => {
              const groupW = Math.min(band * 0.72, stacked || series.length === 1 ? 46 : 46 * series.length),
                x0 = left + band * i + (band - groupW) / 2;
              let acc = 0;
              return series.map((s, si) => {
                const v = s.values[i] ?? 0;
                if (stacked) {
                  const y1 = y(acc + v);
                  const r = (
                    <rect
                      key={`${i}-${si}`}
                      x={x0}
                      y={y1}
                      width={groupW}
                      height={Math.max(0, y(acc) - y1 - (v ? 1.5 : 0))}
                      fill={colors[si]}
                      rx={2}
                    />
                  );
                  acc += v;
                  return r;
                }
                const bw = groupW / series.length;
                return (
                  <g key={`${i}-${si}`}>
                    <rect
                      x={x0 + bw * si + 1}
                      y={y(v)}
                      width={Math.max(2, bw - 2)}
                      height={Math.max(0, y(0) - y(v))}
                      fill={colors[si]}
                      rx={3}
                    />
                    {series.length === 1 && cats.length <= 12 && (
                      <text
                        x={x0 + groupW / 2}
                        y={y(v) - 4}
                        textAnchor="middle"
                        fontSize={10}
                        fontWeight={600}
                        fill={INK.text}
                      >
                        {short(v)}
                      </text>
                    )}
                  </g>
                );
              });
            })}
      </svg>
      {legendH > 0 && <Legend items={series.map((s) => s.name)} colors={colors} width={w} />}
    </div>
  );
}

function Donut({ data, w, h, accent }: { data: ChartData; w: number; h: number; accent: string }) {
  const values = data.series[0]?.values.map((v) => Math.max(0, v ?? 0)) ?? [];
  const total = values.reduce((a, b) => a + b, 0);
  const colors = seriesColors(accent, values.length);
  const side = w > h * 1.5;
  const size = Math.max(40, Math.min(side ? h : h - 44, side ? w * 0.45 : w));
  const r = size / 2 - 4,
    inner = r * 0.62,
    cx = size / 2,
    cy = size / 2;
  let a = -Math.PI / 2;
  const arcs = values.map((v, i) => {
    const sweep = total ? (v / total) * Math.PI * 2 : 0,
      a0 = a,
      a1 = a + sweep;
    a = a1;
    if (!v) return null;
    if (sweep >= Math.PI * 2 - 1e-6)
      return (
        <g key={i}>
          <circle cx={cx} cy={cy} r={(r + inner) / 2} fill="none" stroke={colors[i]} strokeWidth={r - inner} />
        </g>
      );
    const p = (ang: number, rad: number) => `${cx + Math.cos(ang) * rad},${cy + Math.sin(ang) * rad}`;
    const large = sweep > Math.PI ? 1 : 0;
    return (
      <path
        key={i}
        d={`M${p(a0, r)} A${r},${r} 0 ${large} 1 ${p(a1, r)} L${p(a1, inner)} A${inner},${inner} 0 ${large} 0 ${p(a0, inner)} Z`}
        fill={colors[i]}
        stroke="#fff"
        strokeWidth={2}
      />
    );
  });
  return (
    <div
      style={{
        width: w,
        height: h,
        display: 'flex',
        flexDirection: side ? 'row' : 'column',
        alignItems: 'center',
        gap: 10,
      }}
    >
      <svg
        width={size}
        height={size}
        style={{ flex: 'none' }}
        role="img"
        aria-label={data.categories.map((c, i) => `${c}: ${values[i]}`).join(', ')}
      >
        {arcs}
        <text
          x={cx}
          y={cy + 6}
          textAnchor="middle"
          fontSize={Math.max(13, size * 0.17)}
          fontWeight={700}
          fill={INK.text}
        >
          {short(total)}
        </text>
      </svg>
      <Legend
        items={data.categories.map((c, i) => `${c} · ${short(values[i])}`)}
        colors={colors}
        width={side ? w - size - 10 : w}
      />
    </div>
  );
}

function Spark({ values, w, h, color }: { values: number[]; w: number; h: number; color: string }) {
  if (values.length < 2) return <div style={{ width: w, height: h }} />;
  const min = Math.min(...values),
    max = Math.max(...values),
    span = max - min || 1;
  const pts = values
    .map((v, i) => `${(i / (values.length - 1)) * w},${h - 2 - ((v - min) / span) * (h - 4)}`)
    .join(' ');
  return (
    <svg width={w} height={h} aria-hidden="true">
      <polyline points={pts} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

// ----- pieces shared by blocks -----

const Hint = ({ children, w, h }: { children: ReactNode; w?: number; h?: number }) => (
  <div
    style={{
      width: w,
      height: h,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      color: INK.faint,
      fontSize: TYPE.small,
      textAlign: 'center',
    }}
  >
    {children}
  </div>
);

const MOVE: Record<string, [string, string, string, string]> = {
  new: ['New', 'Neu', '#1d4ed8', '#dbeafe'],
  worse: ['▲ Higher', '▲ Höher', INK.bad, '#fee2e2'],
  better: ['▼ Lower', '▼ Tiefer', INK.good, '#dcfce7'],
  same: ['=', '=', INK.faint, 'transparent'],
};
const STATUS_TONE: [RegExp, string, string][] = [
  [/^(on track|done|im ziel|on target|im plan|erledigt|↓)$/i, INK.good, '#dcfce7'],
  [/^(at risk|close|knapp|gefährdet|in progress|in arbeit|→)$/i, INK.warn, '#fef3c7'],
  [/^(delayed|off target|neben dem ziel|verzögert|open|offen|↑)$/i, INK.bad, '#fee2e2'],
];
const Chip = ({ text, ink, fill }: { text: string; ink: string; fill: string }) => (
  <span
    style={{
      display: 'inline-block',
      padding: '1px 7px',
      borderRadius: 999,
      background: fill,
      color: ink,
      fontSize: TYPE.label,
      fontWeight: 600,
      whiteSpace: 'nowrap',
    }}
  >
    {text}
  </span>
);

function Table({
  model,
  from,
  to,
  width,
  lang,
  accent,
  scale,
}: {
  model: TableModel;
  from: number;
  to: number;
  width: number;
  lang: string;
  accent: string;
  scale: RiskMethod;
}) {
  const widths = columnWidths(model.columns, width);
  const cell = (c: TableModel['columns'][number], v: string) => {
    if (c.kind === 'score')
      return v === '–' ? (
        v
      ) : (
        <span
          style={{
            display: 'inline-block',
            minWidth: 26,
            padding: '1px 6px',
            borderRadius: 6,
            background: scoreFill(Number(v), scale),
            color: scoreInk(Number(v), scale),
            fontWeight: 700,
          }}
        >
          {v}
        </span>
      );
    if (c.kind === 'move') {
      const m = MOVE[v] ?? MOVE.same;
      return v === 'same' ? (
        <span style={{ color: INK.faint }}>=</span>
      ) : (
        <Chip text={lang === 'de' ? m[1] : m[0]} ink={m[2]} fill={m[3]} />
      );
    }
    if (c.kind === 'n')
      return (
        <span
          style={{
            display: 'inline-flex',
            width: 20,
            height: 20,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 999,
            background: INK.text,
            color: '#fff',
            fontSize: 10.5,
            fontWeight: 700,
          }}
        >
          {v}
        </span>
      );
    if (c.kind === 'progress' && v !== '') {
      const n = Math.max(0, Math.min(100, Number(v.replace(/[^\d.]/g, '')) || 0));
      return (
        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ flex: 1, height: 6, borderRadius: 3, background: INK.wash, overflow: 'hidden' }}>
            <span style={{ display: 'block', width: `${n}%`, height: '100%', background: accent, borderRadius: 3 }} />
          </span>
          <span style={{ width: 34, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{n}%</span>
        </span>
      );
    }
    if (c.kind === 'status' && v) {
      const tone = STATUS_TONE.find(([re]) => re.test(v));
      return tone ? <Chip text={v} ink={tone[1]} fill={tone[2]} /> : v;
    }
    const [head, ...rest] = v.split('\n');
    return rest.length ? (
      <>
        <span style={{ fontWeight: 600 }}>{head}</span>
        <span style={{ display: 'block', color: INK.soft }}>{rest.join('\n')}</span>
      </>
    ) : (
      v
    );
  };
  return (
    <table
      style={{
        width,
        tableLayout: 'fixed',
        borderCollapse: 'collapse',
        fontSize: TYPE.small,
        lineHeight: '16px',
        color: INK.text,
      }}
    >
      <colgroup>
        {widths.map((w, i) => (
          <col key={i} style={{ width: w }} />
        ))}
      </colgroup>
      <thead>
        <tr style={{ height: TABLE_HEAD }}>
          {model.columns.map((c) => (
            <th
              key={c.key}
              style={{
                padding: '0 6px',
                textAlign: c.align ?? 'left',
                fontSize: 10.5,
                fontWeight: 600,
                color: INK.soft,
                textTransform: 'uppercase',
                letterSpacing: '0.03em',
                borderBottom: `1px solid ${INK.line}`,
                ...ellipsis,
              }}
            >
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {model.rows.slice(from, to).map((r, i) => (
          <tr key={i}>
            {r.map((v, j) => (
              <td
                key={j}
                style={{
                  padding: '6px 6px',
                  verticalAlign: 'top',
                  textAlign: model.columns[j].align ?? 'left',
                  borderBottom: `1px solid ${INK.wash}`,
                  overflowWrap: 'anywhere',
                  whiteSpace: 'pre-wrap',
                  fontVariantNumeric: model.columns[j].align === 'right' ? 'tabular-nums' : undefined,
                }}
              >
                {cell(model.columns[j], v)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const Paragraphs = ({
  items,
  size = TYPE.body,
  color = INK.text,
}: {
  items: string[];
  size?: number;
  color?: string;
}) => (
  <>
    {items.map((p, i) => (
      <p
        key={i}
        style={{
          margin: '0 0 8px',
          fontSize: size,
          lineHeight: TYPE.line,
          color,
          whiteSpace: 'pre-wrap',
          overflowWrap: 'anywhere',
        }}
      >
        {p}
      </p>
    ))}
  </>
);

const More = ({ n, lang }: { n: number; lang: string }) =>
  n > 0 ? (
    <div style={{ marginTop: 4, fontSize: TYPE.label, color: INK.faint }}>
      {tr(lang, `and ${n} more`, `und ${n} weitere`)}
    </div>
  ) : null;

// ----- blocks -----

function RiskMatrix({ d, w, h, lang, scale }: { d: RiskData; w: number; h: number; lang: string; scale: RiskMethod }) {
  const nl = scale.likelihood.length,
    ni = scale.impact.length;
  const axis = 18,
    side = Math.max(60, Math.min(w - axis, h - axis)),
    cell = side / Math.max(nl, ni);
  const at = new Map<string, RiskRow[]>();
  for (const r of d.rows ?? [])
    if (r.likelihood && r.impact) {
      const k = `${r.likelihood}-${r.impact}`;
      at.set(k, [...(at.get(k) ?? []), r]);
    }
  const dot = Math.max(15, Math.min(22, cell / 2.6));
  return (
    <div style={{ width: side + axis, height: side + axis, position: 'relative', margin: '0 auto' }}>
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: axis,
          height: side,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <span style={{ transform: 'rotate(-90deg)', whiteSpace: 'nowrap', fontSize: 10.5, color: INK.soft }}>
          {tr(lang, 'Likelihood', 'Wahrscheinlichkeit')} →
        </span>
      </div>
      <div
        style={{
          position: 'absolute',
          left: axis,
          top: side,
          width: side,
          height: axis,
          textAlign: 'center',
          fontSize: 10.5,
          color: INK.soft,
          lineHeight: `${axis}px`,
        }}
      >
        {tr(lang, 'Impact', 'Auswirkung')} →
      </div>
      {scale.likelihood
        .map((x) => x.value)
        .reverse()
        .map((l, row) =>
          scale.impact
            .map((x) => x.value)
            .map((i, col) => (
              <div
                key={`${l}-${i}`}
                style={{
                  position: 'absolute',
                  left: axis + col * cell + 1.5,
                  top: row * cell + 1.5,
                  width: cell - 3,
                  height: cell - 3,
                  borderRadius: 6,
                  background: scoreFill(l * i, scale),
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignContent: 'center',
                  justifyContent: 'center',
                  gap: 2,
                  padding: 2,
                  overflow: 'hidden',
                }}
              >
                {(at.get(`${l}-${i}`) ?? []).slice(0, 6).map((r) => (
                  <span
                    key={r.id}
                    title={r.title}
                    style={{
                      width: dot,
                      height: dot,
                      borderRadius: 999,
                      background: INK.text,
                      color: '#fff',
                      fontSize: dot * 0.5,
                      fontWeight: 700,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      boxShadow: '0 0 0 2px #fff',
                    }}
                  >
                    {r.n}
                  </span>
                ))}
              </div>
            )),
        )}
    </div>
  );
}

/** The risk criteria (ISO/IEC 27001 6.1.2 a): the levels of both scales and the score bands, as they were when the report was made. */
function RiskMethodTable({ scale, w, lang }: { scale: RiskMethod; w: number; lang: string }) {
  const T = (v: { en: string; de: string }) => (lang === 'de' ? v.de : v.en) || v.en;
  const max = scale.likelihood.length * scale.impact.length;
  const th = {
    textAlign: 'left' as const,
    fontSize: TYPE.label,
    color: INK.soft,
    fontWeight: 600,
    padding: '3px 6px 3px 0',
    borderBottom: `1px solid ${INK.line}`,
  };
  const td = {
    fontSize: TYPE.small,
    color: INK.text,
    padding: '3px 6px 3px 0',
    verticalAlign: 'top' as const,
    borderBottom: `1px solid ${INK.wash}`,
  };
  const levels = (title: string, rows: RiskMethod['likelihood']) => (
    <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: 10 }}>
      <thead>
        <tr>
          <th style={{ ...th, width: 22 }}>#</th>
          <th style={{ ...th, width: '28%' }}>{title}</th>
          <th style={th}>{tr(lang, 'Meaning', 'Bedeutung')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((l) => (
          <tr key={l.value}>
            <td style={{ ...td, fontWeight: 700 }}>{l.value}</td>
            <td style={{ ...td, fontWeight: 600 }}>{T(l.label)}</td>
            <td style={td}>{T(l.description)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <div style={{ width: w }}>
      {levels(tr(lang, 'Likelihood', 'Wahrscheinlichkeit'), scale.likelihood)}
      {levels(tr(lang, 'Impact', 'Auswirkung'), scale.impact)}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 6,
          alignItems: 'center',
          fontSize: TYPE.small,
          color: INK.soft,
        }}
      >
        <span>{tr(lang, 'Score = likelihood × impact:', 'Risikowert = Wahrscheinlichkeit × Auswirkung:')}</span>
        {scale.bands.map((b, i) => (
          <span
            key={b.min}
            style={{
              padding: '1px 7px',
              borderRadius: 6,
              background: TONES[b.color].fill,
              color: TONES[b.color].ink,
              fontWeight: 600,
            }}
          >
            {T(b.label)} {b.min}
            {tr(lang, ' to ', ' bis ')}
            {i < scale.bands.length - 1 ? scale.bands[i + 1].min - 1 : max}
          </span>
        ))}
      </div>
    </div>
  );
}

function Stat({ d, w, h, accent, lang }: { d: Figure; w: number; h: number; accent: string; lang: string }) {
  const big = Math.max(22, Math.min(50, h * 0.36, w * 0.2));
  const delta = d.value !== null && d.previous !== null && d.previous !== undefined ? d.value - d.previous : null;
  const good = delta === null || delta === 0 || d.good === 'none' ? null : delta > 0 === (d.good !== 'down');
  return (
    <div style={{ width: w, height: h, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 2 }}>
      <div style={{ fontSize: TYPE.small, color: INK.soft, lineHeight: 1.25, ...(h < 80 ? ellipsis : {}) }}>
        {d.label}
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <span
          style={{
            fontSize: big,
            fontWeight: 700,
            lineHeight: 1.05,
            color: INK.text,
            letterSpacing: '-0.02em',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {fmtNumber(d.value, d.decimals, d.unit)}
        </span>
        {delta !== null && (
          <span
            style={{
              fontSize: TYPE.small,
              fontWeight: 600,
              color: good === null ? INK.faint : good ? INK.good : INK.bad,
              whiteSpace: 'nowrap',
            }}
          >
            {delta > 0 ? '▲' : delta < 0 ? '▼' : '='}{' '}
            {delta === 0 ? tr(lang, 'unchanged', 'unverändert') : fmtNumber(Math.abs(delta), d.decimals, d.unit)}
          </span>
        )}
      </div>
      <div style={{ height: 3, width: 28, borderRadius: 2, background: accent, marginTop: 4 }} />
    </div>
  );
}

function Movement({ d, w, h, lang }: { d: RiskMovement; w: number; h: number; lang: string }) {
  const groups: [string, string, RiskMoved[], string][] = [
    [tr(lang, 'New', 'Neu'), '#1d4ed8', d.added ?? [], ''],
    [tr(lang, 'Higher', 'Höher'), INK.bad, d.worsened ?? [], '▲'],
    [tr(lang, 'Lower', 'Tiefer'), INK.good, d.improved ?? [], '▼'],
    [tr(lang, 'Closed', 'Geschlossen'), INK.soft, d.closed ?? [], ''],
  ];
  const cols = w < 520 ? 2 : 4,
    colW = (w - (cols - 1) * 12) / cols,
    rowsH = cols === 2 ? h / 2 - 6 : h;
  const fit = Math.max(1, Math.floor((rowsH - 44) / 34));
  return (
    <div
      style={{
        width: w,
        height: h,
        display: 'grid',
        gridTemplateColumns: `repeat(${cols}, ${colW}px)`,
        gap: 12,
        overflow: 'hidden',
      }}
    >
      {groups.map(([label, color, items, arrow]) => (
        <div key={label} style={{ minWidth: 0 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'baseline',
              gap: 6,
              borderBottom: `2px solid ${color}`,
              paddingBottom: 4,
              marginBottom: 6,
            }}
          >
            <span style={{ fontSize: 22, fontWeight: 700, color, lineHeight: 1 }}>{items.length}</span>
            <span style={{ fontSize: TYPE.small, color: INK.soft }}>{label}</span>
          </div>
          {items.slice(0, fit).map((r, i) => (
            <div key={i} style={{ height: 34, fontSize: TYPE.label, lineHeight: '15px' }}>
              <div style={{ ...ellipsis, fontWeight: 600, color: INK.text }}>{r.title}</div>
              <div style={{ color: INK.faint, ...ellipsis }}>
                {r.ref}
                {r.from !== null && r.to !== null && r.from !== r.to
                  ? ` · ${arrow} ${r.from} → ${r.to}`
                  : r.to !== null
                    ? ` · ${r.to}`
                    : ''}
              </div>
            </div>
          ))}
          {items.length > fit && <div style={{ fontSize: TYPE.label, color: INK.faint }}>+{items.length - fit}</div>}
        </div>
      ))}
    </div>
  );
}

function KpiTiles({ rows, w, accent, lang }: { rows: KpiLine[]; w: number; accent: string; lang: string }) {
  const per = tilesPerRow(w),
    tw = (w - (per - 1) * 12) / per;
  const tone: Record<string, string> = { good: INK.good, warn: INK.warn, bad: INK.bad, none: INK.faint };
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, width: w }}>
      {rows.map((k) => (
        <div
          key={k.id}
          style={{
            width: tw,
            height: KPI_TILE.h,
            border: `1px solid ${INK.line}`,
            borderRadius: 8,
            padding: 10,
            boxSizing: 'border-box',
            position: 'relative',
            overflow: 'hidden',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span
              style={{ width: 8, height: 8, borderRadius: 99, background: tone[k.status] ?? INK.faint, flex: 'none' }}
            />
            <span style={{ fontSize: TYPE.small, color: INK.soft, ...ellipsis }}>{k.name}</span>
          </div>
          <div
            style={{
              fontSize: 26,
              fontWeight: 700,
              color: INK.text,
              lineHeight: 1.25,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {fmtNumber(k.value, k.decimals, k.unit)}
          </div>
          <div style={{ fontSize: TYPE.label, color: INK.faint, ...ellipsis }}>
            {k.target !== null ? `${tr(lang, 'Target', 'Ziel')} ${fmtNumber(k.target, k.decimals, k.unit)}` : ''}
            {k.previous !== null && k.value !== null
              ? `${k.target !== null ? ' · ' : ''}${tr(lang, 'before', 'vorher')} ${fmtNumber(k.previous, k.decimals, k.unit)}`
              : ''}
          </div>
          <div style={{ position: 'absolute', right: 10, bottom: 8 }}>
            <Spark values={k.series.map((s) => s.value)} w={Math.min(96, tw * 0.4)} h={30} color={accent} />
          </div>
        </div>
      ))}
    </div>
  );
}

function Maturity({ d, w, h, accent, lang }: { d: MaturityData; w: number; h: number; accent: string; lang: string }) {
  const rows = d.rows ?? [];
  if (!rows.length)
    return (
      <Hint w={w} h={h}>
        –
      </Hint>
    );
  const head = 46,
    rowH = Math.max(20, Math.min(40, (h - head) / rows.length)),
    max = d.max || 4;
  const delta = d.average !== null && d.previous !== null ? d.average - d.previous : null;
  return (
    <div style={{ width: w, height: h, overflow: 'hidden' }}>
      <div style={{ height: head, display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <span style={{ fontSize: 30, fontWeight: 700, color: INK.text, lineHeight: 1 }}>{fmtNumber(d.average, 1)}</span>
        <span style={{ fontSize: TYPE.small, color: INK.faint }}>/ {max}</span>
        {delta !== null && (
          <span
            style={{
              fontSize: TYPE.small,
              fontWeight: 600,
              color: delta > 0 ? INK.good : delta < 0 ? INK.bad : INK.faint,
            }}
          >
            {delta > 0 ? '▲' : delta < 0 ? '▼' : '='} {fmtNumber(Math.abs(delta), 1)}{' '}
            {d.snapshot
              ? tr(
                  lang,
                  `since ${d.snapshot.split('-').reverse().join('/')}`,
                  `seit ${d.snapshot.split('-').reverse().join('.')}`,
                )
              : ''}
          </span>
        )}
        {d.target !== null && (
          <span style={{ marginLeft: 'auto', fontSize: TYPE.small, color: INK.soft }}>
            {tr(lang, 'Target', 'Ziel')} {fmtNumber(d.target, 1)}
          </span>
        )}
      </div>
      {rows.map((r) => (
        <div key={r.code} style={{ height: rowH, display: 'flex', alignItems: 'center', gap: 8, fontSize: TYPE.small }}>
          <span style={{ width: Math.min(170, w * 0.34), color: INK.text, ...ellipsis }}>
            <span style={{ color: INK.faint, fontFamily: 'ui-monospace, monospace', fontSize: 10.5, marginRight: 6 }}>
              {r.code}
            </span>
            {r.title}
          </span>
          <span style={{ flex: 1, height: 8, borderRadius: 4, background: INK.wash, position: 'relative' }}>
            <span
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                bottom: 0,
                width: `${Math.min(100, ((r.average ?? 0) / max) * 100)}%`,
                background: accent,
                borderRadius: 4,
              }}
            />
            {r.target !== null && (
              <span
                style={{
                  position: 'absolute',
                  top: -3,
                  bottom: -3,
                  left: `${Math.min(100, (r.target / max) * 100)}%`,
                  width: 2,
                  background: INK.text,
                }}
              />
            )}
          </span>
          <span style={{ width: 30, textAlign: 'right', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
            {fmtNumber(r.average, 1)}
          </span>
          <span
            style={{
              width: 40,
              textAlign: 'right',
              fontSize: TYPE.label,
              color:
                r.previous === null || r.average === null || r.average === r.previous
                  ? INK.faint
                  : r.average > r.previous
                    ? INK.good
                    : INK.bad,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {r.previous === null || r.average === null
              ? ''
              : `${r.average - r.previous >= 0 ? '+' : ''}${fmtNumber(r.average - r.previous, 1)}`}
          </span>
        </div>
      ))}
    </div>
  );
}

const ASSURANCE: [string, string, string, string][] = [
  ['proven', 'Proven', 'Belegt', '#15803d'],
  ['stale', 'Evidence expired', 'Nachweis abgelaufen', '#d97706'],
  ['failed', 'Test failed', 'Prüfung nicht bestanden', '#b91c1c'],
  ['missing', 'No evidence', 'Kein Nachweis', '#a1a1aa'],
];

/** The gap check reads today's records. On a report about a past period it says which day it shows. */
export const asOfNote = (lang: string, date: string) =>
  tr(
    lang,
    `State of ${date.split('-').reverse().join('/')}, not of the end of the period`,
    `Stand ${date.split('-').reverse().join('.')}, nicht per Ende des Zeitraums`,
  );

/** The open gaps, or how many controls are proven. Confirmations of policies are a table and drawn as one. */
type Coverage = Exclude<AssuranceData, { kind: 'acknowledgements' }>;
function Assurance({ d, w, h, lang }: { d: Coverage; w: number; h: number; lang: string }) {
  if (d.kind === 'gaps') {
    const c: Partial<Record<string, number>> = d.counts ?? {};
    return (
      <div style={{ width: w, height: h, overflow: 'hidden' }}>
        <div style={{ display: 'flex', gap: 16, marginBottom: 8 }}>
          {[
            ['high', tr(lang, 'Serious', 'Schwer'), INK.bad],
            ['medium', tr(lang, 'Medium', 'Mittel'), INK.warn],
            ['low', tr(lang, 'Minor', 'Gering'), INK.soft],
          ].map(([k, label, color]) => (
            <div key={k}>
              <div style={{ fontSize: 24, fontWeight: 700, color, lineHeight: 1.1 }}>{c[k] ?? 0}</div>
              <div style={{ fontSize: TYPE.label, color: INK.soft }}>{label}</div>
            </div>
          ))}
          {d.asOf && (
            <div style={{ marginLeft: 'auto', alignSelf: 'flex-end', fontSize: TYPE.label, color: INK.faint }}>
              {asOfNote(lang, d.asOf)}
            </div>
          )}
        </div>
        {(d.rows ?? []).slice(0, Math.max(0, Math.floor((h - 56) / 32))).map((r, i) => (
          <div key={i} style={{ height: 32, fontSize: TYPE.label, lineHeight: '15px' }}>
            <div style={{ fontWeight: 600, ...ellipsis }}>
              {r.ref} {r.title}
            </div>
            <div style={{ color: INK.soft, ...ellipsis }}>{r.text}</div>
          </div>
        ))}
      </div>
    );
  }
  const counts: Partial<Record<string, number>> = d.counts ?? {},
    total = d.applicable || 0;
  if (!total)
    return (
      <Hint w={w} h={h}>
        –
      </Hint>
    );
  const pct = Math.round(((counts.proven ?? 0) / total) * 100);
  return (
    <div style={{ width: w, height: h, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <span style={{ fontSize: 34, fontWeight: 700, lineHeight: 1, color: INK.text }}>{pct}%</span>
        <span style={{ fontSize: TYPE.small, color: INK.soft }}>
          {counts.proven ?? 0} / {total}
        </span>
      </div>
      <div style={{ display: 'flex', height: 12, borderRadius: 6, overflow: 'hidden', gap: 2 }}>
        {ASSURANCE.map(([k, , , color]) =>
          counts[k] ? <span key={k} style={{ flex: counts[k], background: color }} /> : null,
        )}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 12px', fontSize: TYPE.label, color: INK.soft }}>
        {ASSURANCE.map(([k, en, de, color]) => (
          <span key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 8, height: 8, borderRadius: 2, background: color }} />
            {tr(lang, en, de)} {counts[k] ?? 0}
          </span>
        ))}
      </div>
    </div>
  );
}

const HEADING = { xl: 44, lg: 30, md: 20 } as const;

export function BlockBody({
  placed,
  data,
  branding,
  pages,
  w,
  h,
}: {
  placed: Placed;
  data: Resolved;
  branding: Branding;
  pages?: RPage[];
  w: number;
  h: number;
}) {
  const { block } = placed;
  const filling = data.blocks[block.id],
    o = block.options ?? {},
    lang = data.language,
    accent = branding.accent || '#4f46e5';
  const error = errorOf(filling);
  if (error)
    return (
      <Hint w={w} h={h}>
        {error}
      </Hint>
    );
  if (!filling && !['divider', 'toc'].includes(block.type))
    return (
      <Hint w={w} h={h}>
        …
      </Hint>
    );
  const table = tableOf(block, filling, lang);
  if (table)
    return table.rows.length ? (
      <>
        <Table
          model={table}
          from={placed.from}
          to={placed.to < 0 ? table.rows.length : placed.to}
          width={w}
          lang={lang}
          accent={accent}
          scale={scaleOf(data)}
        />
        <More n={placed.more} lang={lang} />
      </>
    ) : (
      <Hint w={w} h={Math.min(h, 60)}>
        {tr(lang, 'Nothing to show', 'Keine Einträge')}
      </Hint>
    );
  const f = filled(block, filling);
  switch (f.type) {
    case 'heading':
      return (
        <div
          style={{
            width: w,
            height: h,
            display: 'flex',
            alignItems: 'center',
            justifyContent: o.align === 'center' ? 'center' : 'flex-start',
            textAlign: o.align === 'center' ? 'center' : 'left',
          }}
        >
          <span
            style={{
              fontSize: HEADING[(o.size as keyof typeof HEADING) ?? 'lg'] ?? 30,
              fontWeight: 700,
              lineHeight: 1.12,
              letterSpacing: '-0.02em',
              color: INK.text,
            }}
          >
            {f.d.text}
          </span>
        </div>
      );
    case 'text': {
      const ps = paragraphsOf(f.d.text);
      return (
        <div style={{ textAlign: o.align === 'center' ? 'center' : 'left' }}>
          <Paragraphs
            items={placed.to < 0 ? ps : ps.slice(placed.from, placed.to)}
            color={o.muted ? INK.soft : INK.text}
          />
          <More n={placed.more} lang={lang} />
        </div>
      );
    }
    case 'callout':
      return (
        <div
          style={{
            width: w,
            height: h,
            boxSizing: 'border-box',
            display: 'flex',
            alignItems: 'center',
            padding: '0 16px',
            borderRadius: 10,
            borderLeft: `4px solid ${o.tone === 'warn' ? INK.warn : o.tone === 'neutral' ? INK.faint : accent}`,
            background:
              o.tone === 'warn'
                ? '#fffbeb'
                : o.tone === 'neutral'
                  ? INK.wash
                  : `color-mix(in srgb, ${accent} 8%, #fff)`,
            fontSize: 16,
            fontWeight: 600,
            lineHeight: 1.3,
            color: INK.text,
            overflow: 'hidden',
          }}
        >
          {f.d.text}
        </div>
      );
    case 'image':
      return f.d.src ? (
        <img
          src={f.d.src}
          alt=""
          style={{
            width: w,
            height: h,
            objectFit: o.fit === 'cover' ? 'cover' : 'contain',
            borderRadius: o.fit === 'cover' ? 10 : 0,
          }}
        />
      ) : (
        <Hint w={w} h={h}>
          {tr(lang, 'No image chosen', 'Kein Bild gewählt')}
        </Hint>
      );
    case 'divider':
      return (
        <div style={{ width: w, height: h, display: 'flex', alignItems: 'center' }}>
          <div style={{ width: '100%', height: 1, background: INK.line }} />
        </div>
      );
    case 'toc':
      return (
        <div style={{ fontSize: TYPE.body, lineHeight: 1.9 }}>
          {(pages ?? [])
            .filter((p) => p.title && !p.continued)
            .map((p) => (
              <div key={p.key} style={{ display: 'flex', gap: 8 }}>
                <span style={ellipsis}>{p.title}</span>
                <span style={{ flex: 1, borderBottom: `1px dotted ${INK.faint}`, marginBottom: 7 }} />
                <span style={{ color: INK.soft, fontVariantNumeric: 'tabular-nums' }}>{p.number}</span>
              </div>
            ))}
        </div>
      );
    case 'field': {
      const d = f.d;
      if (d.type === 'missing')
        return (
          <Hint w={w} h={h}>
            {tr(lang, 'Choose a field', 'Feld wählen')}
          </Hint>
        );
      if (d.type === 'longtext') {
        const ps = paragraphsOf(d.value ?? '');
        return ps.length ? (
          <>
            <Paragraphs items={placed.to < 0 ? ps : ps.slice(placed.from, placed.to)} />
            <More n={placed.more} lang={lang} />
          </>
        ) : (
          <Hint w={w} h={Math.min(h, 60)}>
            {tr(lang, 'Not filled in yet', 'Noch nicht ausgefüllt')}
          </Hint>
        );
      }
      if (d.type === 'calc' || d.type === 'number')
        return <Stat d={{ ...d, good: 'none' }} w={w} h={h} accent={accent} lang={lang} />;
      // A list and chosen records are tables, drawn above.
      if (d.type === 'list' || d.type === 'records') return null;
      return (
        <div style={{ fontSize: TYPE.body, color: INK.text, lineHeight: TYPE.line }}>
          {d.type === 'boolean'
            ? d.value
              ? tr(lang, 'Yes', 'Ja')
              : tr(lang, 'No', 'Nein')
            : d.type === 'date' && d.value
              ? String(d.value)
                  .split('-')
                  .reverse()
                  .join(lang === 'de' ? '.' : '/')
              : String(d.value ?? '') || '–'}
        </div>
      );
    }
    case 'stat':
      return <Stat d={f.d} w={w} h={h} accent={accent} lang={lang} />;
    case 'chart':
      return <Chart kind={o.kind ?? 'bar'} data={f.d} w={w} h={h} accent={accent} />;
    case 'riskMatrix':
      return <RiskMatrix d={f.d} w={w} h={h} lang={lang} scale={scaleOf(data)} />;
    case 'riskMethod':
      return <RiskMethodTable scale={scaleOf(data)} w={w} lang={lang} />;
    case 'riskMovement':
      return <Movement d={f.d} w={w} h={h} lang={lang} />;
    case 'kpis': {
      const d = f.d;
      const per = tilesPerRow(w);
      const rows = placed.to < 0 ? d.rows : d.rows.slice(placed.from * per, placed.to * per);
      return rows.length ? (
        <>
          <KpiTiles rows={rows} w={w} accent={accent} lang={lang} />
          <More n={placed.more ? d.rows.length - placed.to * per : 0} lang={lang} />
        </>
      ) : (
        <Hint w={w} h={Math.min(h, 60)}>
          {tr(lang, 'No key figures chosen', 'Keine Kennzahlen gewählt')}
        </Hint>
      );
    }
    case 'maturity':
      return <Maturity d={f.d} w={w} h={h} accent={accent} lang={lang} />;
    case 'assurance':
      return f.d.kind === 'acknowledgements' ? null : <Assurance d={f.d} w={w} h={h} lang={lang} />;
    default:
      return null;
  }
}

/** The label of the field a block shows. */
const labelOf = (d: BlockData | undefined) => (d && 'label' in d ? (d.label ?? '') : '');

/** The title a block shows above its content: its own, or the label of the field it displays. */
export const blockTitle = (block: Block, data: Resolved) =>
  data.texts.blocks[block.id] ||
  (block.type === 'field' && block.options?.showLabel ? labelOf(data.blocks[block.id]) : '');

export function BlockView({
  placed,
  data,
  branding,
  pages,
}: {
  placed: Placed;
  data: Resolved;
  branding: Branding;
  pages?: RPage[];
}) {
  const { block, rect } = placed;
  const pad = padOf(block);
  const title = block.type === 'stat' ? '' : blockTitle(block, data);
  const innerH = rect.h - 2 * pad - (title ? TITLE_H : 0);
  return (
    <div
      style={{
        position: 'absolute',
        left: rect.x,
        top: rect.y,
        width: rect.w,
        height: rect.h,
        boxSizing: 'border-box',
        padding: pad,
        overflow: 'hidden',
        ...(pad ? card : {}),
      }}
    >
      {title && (
        <div style={{ height: TITLE_H, fontSize: TYPE.small, fontWeight: 600, color: INK.soft, ...ellipsis }}>
          {title}
          {placed.continued ? ` (${data.language === 'de' ? 'Fortsetzung' : 'continued'})` : ''}
        </div>
      )}
      <BlockBody placed={placed} data={data} branding={branding} pages={pages} w={rect.w - 2 * pad} h={innerH} />
    </div>
  );
}

export function PageFrame({
  def,
  page,
  data,
  branding,
  total,
  children,
}: {
  def: Definition;
  page: Pick<RPage, 'title' | 'number' | 'hasHeader' | 'continued'>;
  data: Resolved;
  branding: Branding;
  total: number;
  children: ReactNode;
}) {
  const f = FORMATS[def.format];
  return (
    <div
      className="report-page"
      style={{
        position: 'relative',
        width: f.w,
        height: f.h,
        background: '#fff',
        color: INK.text,
        overflow: 'hidden',
        fontFamily: "'Inter', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif",
        colorScheme: 'light',
      }}
    >
      {page.hasHeader && (
        <div
          style={{
            position: 'absolute',
            left: f.margin,
            right: f.margin,
            top: f.margin,
            height: 44,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <span
            style={{ width: 4, height: 26, borderRadius: 2, background: branding.accent || '#4f46e5', flex: 'none' }}
          />
          <span style={{ fontSize: TYPE.title, fontWeight: 700, letterSpacing: '-0.015em', flex: 1, ...ellipsis }}>
            {page.title}
            {page.continued && (
              <span style={{ fontWeight: 400, color: INK.faint, fontSize: TYPE.body }}>
                {' '}
                · {data.language === 'de' ? 'Fortsetzung' : 'continued'}
              </span>
            )}
          </span>
          {def.header.logo && branding.logo && (
            <img src={branding.logo} alt="" style={{ height: 30, maxWidth: 150, objectFit: 'contain' }} />
          )}
        </div>
      )}
      {!page.hasHeader && (
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            bottom: 0,
            width: 10,
            background: branding.accent || '#4f46e5',
          }}
        />
      )}
      {!page.hasHeader && def.header.logo && branding.logo && (
        <img
          src={branding.logo}
          alt=""
          style={{
            position: 'absolute',
            right: f.margin,
            top: f.margin,
            height: 34,
            maxWidth: 170,
            objectFit: 'contain',
          }}
        />
      )}
      {children}
      <div
        style={{
          position: 'absolute',
          left: f.margin,
          right: f.margin,
          bottom: f.margin - 14,
          height: FOOTER - 10,
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          fontSize: 10.5,
          color: INK.faint,
          borderTop: `1px solid ${INK.wash}`,
        }}
      >
        <span style={{ flex: 1, ...ellipsis }}>{data.texts.footer}</span>
        {def.footer.period && <span>{data.periodLabel}</span>}
        {def.footer.pageNumbers && (
          <span style={{ fontVariantNumeric: 'tabular-nums' }}>
            {page.number} / {total}
          </span>
        )}
      </div>
    </div>
  );
}

export function PageView({
  def,
  page,
  data,
  branding,
  pages,
}: {
  def: Definition;
  page: RPage;
  data: Resolved;
  branding: Branding;
  pages: RPage[];
}) {
  return (
    <PageFrame def={def} page={page} data={data} branding={branding} total={pages.length}>
      {page.blocks.map((p) => (
        <BlockView key={p.block.id + p.from} placed={p} data={data} branding={branding} pages={pages} />
      ))}
    </PageFrame>
  );
}

/** Shows a fixed-size page scaled to the width (and optionally the height) of its container. */
export function Scaled({
  w,
  h,
  fitHeight,
  className,
  children,
}: {
  w: number;
  h: number;
  fitHeight?: boolean;
  className?: string;
  children: ReactNode | ((scale: number) => ReactNode);
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () =>
      setScale(Math.max(0.05, Math.min(el.clientWidth / w, fitHeight ? el.clientHeight / h : Infinity)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [w, h, fitHeight]);
  return (
    <div
      ref={ref}
      className={className}
      style={{
        width: '100%',
        height: fitHeight ? '100%' : undefined,
        display: 'flex',
        justifyContent: 'center',
        alignItems: fitHeight ? 'center' : undefined,
      }}
    >
      {scale > 0 && (
        <div style={{ width: w * scale, height: h * scale, flex: 'none' }}>
          <div style={{ width: w, height: h, transform: `scale(${scale})`, transformOrigin: '0 0' }}>
            {typeof children === 'function' ? children(scale) : children}
          </div>
        </div>
      )}
    </div>
  );
}

export type { Rect };
