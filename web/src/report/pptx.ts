/**
 * Writes a report as a PowerPoint file in the browser. Text stays text, tables stay tables and charts are real
 * PowerPoint charts, so the file can be edited afterwards. Positions come from the same layout as the screen view.
 */
import type PptxGenJS from 'pptxgenjs';
import { TONES } from '../scales';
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
  type Branding,
  type Definition,
  type Figure,
  type Rect,
  type Resolved,
  type RiskMoved,
  type RiskRow,
} from './model';
import { toPngDataUrl } from '../branding';
import {
  KPI_TILE,
  TITLE_H,
  columnWidths,
  layout,
  padOf,
  paragraphsOf,
  tableOf,
  tilesPerRow,
  type Placed,
} from './layout';
import { asOfNote, blockTitle } from './render';

const I = (px: number) => px / 96;
const PT = (px: number) => Math.round(px * 0.75 * 10) / 10;
const hex = (c: string) => c.replace('#', '').toUpperCase();
const FONT = 'Arial';
const tr = (lang: string, en: string, de: string) => (lang === 'de' ? de : en);
type Cell = PptxGenJS.TableCell;
type Run = PptxGenJS.TextProps;
/** A line under a cell and nothing on its other sides. */
const under = (color: string): NonNullable<PptxGenJS.TableCellProps['border']> => [
  { type: 'none' },
  { type: 'none' },
  { type: 'solid', color: hex(color), pt: 0.5 },
  { type: 'none' },
];

/** PowerPoint cannot be trusted with SVG or WebP, so every image goes in as PNG, with its size known for fitting. */
async function toPng(src: string): Promise<{ data: string; w: number; h: number } | null> {
  const png = await toPngDataUrl(src);
  return png ? { data: png.url.replace(/^data:/, ''), w: png.w, h: png.h } : null;
}
const contain = (img: { w: number; h: number }, r: Rect, align: 'left' | 'right' | 'center' = 'center'): Rect => {
  const k = Math.min(r.w / img.w, r.h / img.h),
    w = img.w * k,
    h = img.h * k;
  return {
    x: align === 'left' ? r.x : align === 'right' ? r.x + r.w - w : r.x + (r.w - w) / 2,
    y: r.y + (r.h - h) / 2,
    w,
    h,
  };
};

export async function exportPptx(def: Definition, data: Resolved, branding: Branding, name: string): Promise<void> {
  const Pptx = (await import('pptxgenjs')).default;
  const pptx = new Pptx();
  const f = FORMATS[def.format],
    lang = data.language,
    accent = branding.accent || '#4f46e5',
    scale = scaleOf(data);
  pptx.defineLayout({ name: 'REPORT', width: f.inches[0], height: f.inches[1] });
  pptx.layout = 'REPORT';
  pptx.title = data.title;
  pptx.company = data.org;
  const logo = def.header.logo && branding.logo ? await toPng(branding.logo) : null;
  const pages = layout(def, data);

  for (const page of pages) {
    const slide = pptx.addSlide();
    slide.background = { color: 'FFFFFF' };
    const box = (r: Rect) => ({ x: I(r.x), y: I(r.y), w: I(r.w), h: I(r.h) });
    const text = (s: string | Run[], r: Rect, o: PptxGenJS.TextPropsOptions = {}) =>
      slide.addText(s, {
        ...box(r),
        fontFace: FONT,
        fontSize: PT(TYPE.body),
        color: hex(INK.text),
        margin: 0,
        valign: 'top',
        ...o,
      });
    const rect = (r: Rect, fill: string | null, o: PptxGenJS.ShapeProps = {}) =>
      slide.addShape(pptx.ShapeType.roundRect, {
        ...box(r),
        rectRadius: Math.min(0.08, I(Math.min(r.w, r.h)) / 2),
        fill: fill ? { color: hex(fill) } : { color: 'FFFFFF', transparency: 100 },
        line: { color: 'FFFFFF', width: 0, transparency: 100 },
        ...o,
      });

    if (page.hasHeader) {
      rect({ x: f.margin, y: f.margin + 9, w: 4, h: 26 }, accent);
      text(
        page.title + (page.continued ? ` · ${tr(lang, 'continued', 'Fortsetzung')}` : ''),
        { x: f.margin + 16, y: f.margin, w: f.w - 2 * f.margin - 190, h: 44 },
        { fontSize: PT(TYPE.title), bold: true, valign: 'middle' },
      );
    } else
      slide.addShape(pptx.ShapeType.rect, {
        x: 0,
        y: 0,
        w: I(10),
        h: I(f.h),
        fill: { color: hex(accent) },
        line: { color: hex(accent), width: 0 },
      });
    if (logo) {
      const r = contain(
        logo,
        { x: f.w - f.margin - 170, y: f.margin + (page.hasHeader ? 7 : 0), w: 170, h: page.hasHeader ? 30 : 34 },
        'right',
      );
      slide.addImage({ data: logo.data, ...box(r) });
    }
    const fy = f.h - f.margin + 14 - (FOOTER - 10);
    slide.addShape(pptx.ShapeType.line, {
      x: I(f.margin),
      y: I(fy),
      w: I(f.w - 2 * f.margin),
      h: 0,
      line: { color: hex(INK.wash), width: 0.75 },
    });
    const right = [
      def.footer.period ? data.periodLabel : '',
      def.footer.pageNumbers ? `${page.number} / ${pages.length}` : '',
    ]
      .filter(Boolean)
      .join('     ');
    text(
      data.texts.footer,
      { x: f.margin, y: fy, w: (f.w - 2 * f.margin) * 0.6, h: FOOTER - 10 },
      { fontSize: PT(10.5), color: hex(INK.faint), valign: 'middle' },
    );
    if (right)
      text(
        right,
        { x: f.margin + (f.w - 2 * f.margin) * 0.6, y: fy, w: (f.w - 2 * f.margin) * 0.4, h: FOOTER - 10 },
        { fontSize: PT(10.5), color: hex(INK.faint), valign: 'middle', align: 'right' },
      );

    for (const placed of page.blocks) await block(placed);

    async function block(placed: Placed) {
      const { block: b, rect: outer } = placed;
      const filling = data.blocks[b.id],
        o = b.options ?? {},
        pad = padOf(b);
      if (pad) rect(outer, '#ffffff', { line: { color: hex(INK.line), width: 0.75 } });
      const title = b.type === 'stat' ? '' : blockTitle(b, data);
      let r: Rect = { x: outer.x + pad, y: outer.y + pad, w: outer.w - 2 * pad, h: outer.h - 2 * pad };
      if (title) {
        text(
          title + (placed.continued ? ` (${tr(lang, 'continued', 'Fortsetzung')})` : ''),
          { ...r, h: TITLE_H },
          { fontSize: PT(TYPE.small), bold: true, color: hex(INK.soft) },
        );
        r = { ...r, y: r.y + TITLE_H, h: r.h - TITLE_H };
      }
      const hint = (s: string) =>
        text(s, r, { fontSize: PT(TYPE.small), color: hex(INK.faint), align: 'center', valign: 'middle' });
      const error = errorOf(filling);
      if (error) return hint(error);
      if (!filling && !['divider', 'toc'].includes(b.type)) return;
      const more = (n: number) => (n > 0 ? tr(lang, `and ${n} more`, `und ${n} weitere`) : '');

      const table = tableOf(b, filling, lang);
      if (table) {
        if (!table.rows.length) return hint(tr(lang, 'Nothing to show', 'Keine Einträge'));
        const widths = columnWidths(table.columns, r.w);
        const head = table.columns.map((c): Cell => ({
          text: c.label.toUpperCase(),
          options: {
            bold: true,
            fontSize: 7.5,
            color: hex(INK.soft),
            align: c.align ?? 'left',
            border: under(INK.line),
          },
        }));
        const body = table.rows.slice(placed.from, placed.to < 0 ? undefined : placed.to).map((cells) =>
          cells.map((v, j): Cell => {
            const c = table.columns[j];
            const base: PptxGenJS.TableCellProps = {
              fontSize: PT(TYPE.small),
              color: hex(INK.text),
              align: c.align ?? 'left',
              valign: 'top',
              border: under(INK.wash),
            };
            if (c.kind === 'score' && v !== '–')
              return {
                text: v,
                options: {
                  ...base,
                  bold: true,
                  fill: { color: hex(scoreFill(Number(v), scale)) },
                  color: hex(scoreInk(Number(v), scale)),
                },
              };
            if (c.kind === 'move')
              return {
                text:
                  v === 'new'
                    ? tr(lang, 'New', 'Neu')
                    : v === 'worse'
                      ? tr(lang, '▲ Higher', '▲ Höher')
                      : v === 'better'
                        ? tr(lang, '▼ Lower', '▼ Tiefer')
                        : '=',
                options: {
                  ...base,
                  bold: v !== 'same',
                  color: hex(v === 'worse' ? INK.bad : v === 'better' ? INK.good : v === 'new' ? '#1d4ed8' : INK.faint),
                },
              };
            if (c.kind === 'progress' && v !== '') return { text: `${v.replace(/[^\d.]/g, '') || 0}%`, options: base };
            const [first, ...rest] = v.split('\n');
            return rest.length
              ? {
                  text: [
                    { text: first, options: { bold: true, breakLine: true } },
                    { text: rest.join('\n'), options: { color: hex(INK.soft) } },
                  ],
                  options: base,
                }
              : { text: v, options: base };
          }),
        );
        slide.addTable([head, ...body], {
          x: I(r.x),
          y: I(r.y),
          w: I(r.w),
          colW: widths.map(I),
          fontFace: FONT,
          margin: [3, 4, 3, 4],
          autoPage: false,
        });
        if (placed.more)
          text(
            more(placed.more),
            { x: r.x, y: r.y + r.h - 14, w: r.w, h: 14 },
            { fontSize: PT(TYPE.label), color: hex(INK.faint) },
          );
        return;
      }
      const paras = (items: string[], color = INK.text) =>
        text(
          items.map((p, i) => ({ text: p, options: { breakLine: i < items.length - 1, paraSpaceAfter: 6 } })),
          r,
          { color: hex(color), lineSpacingMultiple: 1.2 },
        );
      const stat = (s: Figure, at: Rect) => {
        const big = Math.max(22, Math.min(50, at.h * 0.36, at.w * 0.2));
        const delta = s.value !== null && s.previous !== null && s.previous !== undefined ? s.value - s.previous : null;
        const good = delta === null || delta === 0 || s.good === 'none' ? null : delta > 0 === (s.good !== 'down');
        const top = at.y + Math.max(0, (at.h - (big * 1.15 + 40)) / 2);
        text(s.label ?? '', { x: at.x, y: top, w: at.w, h: 18 }, { fontSize: PT(TYPE.small), color: hex(INK.soft) });
        text(
          [
            { text: fmtNumber(s.value, s.decimals, s.unit), options: { fontSize: PT(big), bold: true } },
            ...(delta !== null
              ? [
                  {
                    text: `   ${delta > 0 ? '▲' : delta < 0 ? '▼' : '='} ${delta === 0 ? tr(lang, 'unchanged', 'unverändert') : fmtNumber(Math.abs(delta), s.decimals, s.unit)}`,
                    options: {
                      fontSize: PT(TYPE.small),
                      bold: true,
                      color: hex(good === null ? INK.faint : good ? INK.good : INK.bad),
                    },
                  },
                ]
              : []),
          ],
          { x: at.x, y: top + 18, w: at.w, h: big * 1.15 },
          { valign: 'middle' },
        );
        rect({ x: at.x, y: top + 22 + big * 1.15, w: 28, h: 3 }, accent);
      };

      const f = filled(b, filling);
      switch (f.type) {
        case 'heading':
          text(f.d.text, r, {
            fontSize: PT({ xl: 44, lg: 30, md: 20 }[o.size ?? 'lg'] ?? 30),
            bold: true,
            valign: 'middle',
            align: o.align === 'center' ? 'center' : 'left',
          });
          break;
        case 'text': {
          const ps = paragraphsOf(f.d.text);
          paras(placed.to < 0 ? ps : ps.slice(placed.from, placed.to), o.muted ? INK.soft : INK.text);
          break;
        }
        case 'callout':
          rect(r, o.tone === 'warn' ? '#fffbeb' : INK.wash);
          rect(
            { x: r.x, y: r.y, w: 4, h: r.h },
            o.tone === 'warn' ? INK.warn : o.tone === 'neutral' ? INK.faint : accent,
          );
          text(
            f.d.text,
            { x: r.x + 18, y: r.y, w: r.w - 30, h: r.h },
            { fontSize: PT(16), bold: true, valign: 'middle' },
          );
          break;
        case 'image': {
          const img = f.d.src ? await toPng(f.d.src) : null;
          if (img) slide.addImage({ data: img.data, ...box(contain(img, r)) });
          break;
        }
        case 'divider':
          slide.addShape(pptx.ShapeType.line, {
            x: I(r.x),
            y: I(r.y + r.h / 2),
            w: I(r.w),
            h: 0,
            line: { color: hex(INK.line), width: 0.75 },
          });
          break;
        case 'toc':
          text(
            pages
              .filter((p) => p.title && !p.continued)
              .map((p, i, all) => ({ text: `${p.title}\t${p.number}`, options: { breakLine: i < all.length - 1 } })),
            r,
            { lineSpacingMultiple: 1.5 },
          );
          break;
        case 'field': {
          const d = f.d;
          // A list and chosen records are tables, written above.
          if (d.type === 'missing' || d.type === 'list' || d.type === 'records') break;
          if (d.type === 'longtext') {
            const ps = paragraphsOf(d.value ?? '');
            if (ps.length) paras(placed.to < 0 ? ps : ps.slice(placed.from, placed.to));
            else hint(tr(lang, 'Not filled in yet', 'Noch nicht ausgefüllt'));
          } else if (d.type === 'calc' || d.type === 'number') stat({ ...d, good: 'none' }, r);
          else
            text(
              d.type === 'boolean'
                ? d.value
                  ? tr(lang, 'Yes', 'Ja')
                  : tr(lang, 'No', 'Nein')
                : d.type === 'date' && d.value
                  ? String(d.value)
                      .split('-')
                      .reverse()
                      .join(lang === 'de' ? '.' : '/')
                  : String(d.value ?? '') || '–',
              r,
            );
          break;
        }
        case 'stat':
          stat(f.d, r);
          break;
        case 'chart': {
          const cats = f.d.categories ?? [],
            series = f.d.series ?? [];
          if (!cats.length || !series.length) {
            hint('–');
            break;
          }
          const kind = o.kind ?? 'bar';
          const base = {
            ...box(r),
            chartColors: seriesColors(accent, kind === 'donut' ? cats.length : series.length).map(hex),
            legendFontSize: 8,
            legendFontFace: FONT,
            legendColor: hex(INK.soft),
          };
          if (kind === 'donut')
            slide.addChart(
              pptx.ChartType.doughnut,
              [{ name: series[0].name, labels: cats, values: series[0].values.map((v) => v ?? 0) }],
              {
                ...base,
                holeSize: 62,
                showLegend: true,
                legendPos: r.w > r.h * 1.5 ? 'r' : 'b',
                showPercent: false,
                showValue: true,
                dataLabelFontSize: 8,
                dataLabelColor: 'FFFFFF',
                dataBorder: { pt: 1.5, color: 'FFFFFF' },
              },
            );
          else
            slide.addChart(
              kind === 'line' ? pptx.ChartType.line : pptx.ChartType.bar,
              series.map((s) => ({ name: s.name, labels: cats, values: s.values.map((v) => v ?? 0) })),
              {
                ...base,
                barDir: 'col',
                barGrouping: kind === 'stacked' ? 'stacked' : 'clustered',
                barGapWidthPct: 60,
                showLegend: series.length > 1,
                legendPos: 'b',
                lineSize: 2,
                lineDataSymbolSize: 6,
                catAxisLabelFontSize: 8,
                valAxisLabelFontSize: 8,
                catAxisLabelColor: hex(INK.soft),
                valAxisLabelColor: hex(INK.faint),
                catAxisLabelFontFace: FONT,
                valAxisLabelFontFace: FONT,
                valGridLine: { color: hex(INK.line), size: 0.5 },
                catGridLine: { style: 'none' },
                valAxisLineShow: false,
                catAxisLineShow: false,
                valAxisMinVal: 0,
                showValue: kind === 'bar' && series.length === 1 && cats.length <= 12,
                dataLabelFontSize: 8,
                dataLabelColor: hex(INK.text),
                dataLabelPosition: 'outEnd',
              },
            );
          break;
        }
        case 'riskMatrix': {
          const axis = 18,
            side = Math.max(60, Math.min(r.w - axis, r.h - axis)),
            cell = side / Math.max(scale.likelihood.length, scale.impact.length),
            x0 = r.x + (r.w - side - axis) / 2 + axis,
            y0 = r.y;
          const at = new Map<string, RiskRow[]>();
          for (const row of f.d.rows ?? [])
            if (row.likelihood && row.impact) {
              const k = `${row.likelihood}-${row.impact}`;
              at.set(k, [...(at.get(k) ?? []), row]);
            }
          const dot = Math.max(15, Math.min(22, cell / 2.6));
          scale.likelihood
            .map((x) => x.value)
            .reverse()
            .forEach((l, row) =>
              scale.impact
                .map((x) => x.value)
                .forEach((imp, col) => {
                  const cr = { x: x0 + col * cell + 1.5, y: y0 + row * cell + 1.5, w: cell - 3, h: cell - 3 };
                  rect(cr, scoreFill(l * imp, scale));
                  const items = (at.get(`${l}-${imp}`) ?? []).slice(0, 6),
                    per = Math.max(1, Math.min(items.length, Math.floor(cr.w / (dot + 3)))),
                    lines = Math.ceil(items.length / per);
                  items.forEach((it, i) => {
                    const cx = cr.x + (cr.w - per * (dot + 3) + 3) / 2 + (i % per) * (dot + 3),
                      cy = cr.y + (cr.h - lines * (dot + 3) + 3) / 2 + Math.floor(i / per) * (dot + 3);
                    slide.addText(String(it.n), {
                      ...box({ x: cx, y: cy, w: dot, h: dot }),
                      shape: pptx.ShapeType.ellipse,
                      fill: { color: hex(INK.text) },
                      line: { color: 'FFFFFF', width: 1.5 },
                      color: 'FFFFFF',
                      bold: true,
                      fontSize: PT(dot * 0.5),
                      fontFace: FONT,
                      align: 'center',
                      valign: 'middle',
                      margin: 0,
                    });
                  });
                }),
            );
          text(
            `${tr(lang, 'Impact', 'Auswirkung')} →`,
            { x: x0, y: y0 + side, w: side, h: axis },
            { fontSize: PT(10.5), color: hex(INK.soft), align: 'center', valign: 'middle' },
          );
          text(
            `${tr(lang, 'Likelihood', 'Wahrscheinlichkeit')} →`,
            { x: x0 - axis - 2, y: y0, w: axis, h: side },
            { fontSize: PT(10.5), color: hex(INK.soft), align: 'center', valign: 'middle', vert: 'vert270' },
          );
          break;
        }
        case 'riskMethod': {
          // The risk criteria as the report was made: levels of both scales, then the score bands.
          const T = (v: { en: string; de: string }) => (lang === 'de' ? v.de : v.en) || v.en;
          const max = scale.likelihood.length * scale.impact.length;
          const cellOpt: PptxGenJS.TableCellProps = {
            fontSize: PT(TYPE.small),
            color: hex(INK.text),
            valign: 'top',
            border: under(INK.wash),
          };
          const head = (s: string): Cell => ({
            text: s.toUpperCase(),
            options: { ...cellOpt, bold: true, fontSize: 7.5, color: hex(INK.soft) },
          });
          const rows: Cell[][] = [];
          for (const [title, levels] of [
            [tr(lang, 'Likelihood', 'Wahrscheinlichkeit'), scale.likelihood],
            [tr(lang, 'Impact', 'Auswirkung'), scale.impact],
          ] as const) {
            rows.push([head('#'), head(title), head(tr(lang, 'Meaning', 'Bedeutung'))]);
            for (const l of levels)
              rows.push([
                { text: String(l.value), options: { ...cellOpt, bold: true } },
                { text: T(l.label), options: { ...cellOpt, bold: true } },
                { text: T(l.description), options: cellOpt },
              ]);
          }
          rows.push([head(''), head(tr(lang, 'Band', 'Stufe')), head(tr(lang, 'Score', 'Risikowert'))]);
          scale.bands.forEach((b, i) =>
            rows.push([
              { text: '', options: { ...cellOpt, fill: { color: hex(TONES[b.color].fill) } } },
              { text: T(b.label), options: { ...cellOpt, bold: true, color: hex(TONES[b.color].ink) } },
              {
                text: `${b.min}${tr(lang, ' to ', ' bis ')}${i < scale.bands.length - 1 ? scale.bands[i + 1].min - 1 : max}`,
                options: cellOpt,
              },
            ]),
          );
          slide.addTable(rows, { ...box(r), colW: [0.3, I(r.w) * 0.3, I(r.w) * 0.7 - 0.3], autoPage: false });
          break;
        }
        case 'riskMovement': {
          const groups: [string, string, RiskMoved[], string][] = [
            [tr(lang, 'New', 'Neu'), '#1d4ed8', f.d.added ?? [], ''],
            [tr(lang, 'Higher', 'Höher'), INK.bad, f.d.worsened ?? [], '▲'],
            [tr(lang, 'Lower', 'Tiefer'), INK.good, f.d.improved ?? [], '▼'],
            [tr(lang, 'Closed', 'Geschlossen'), INK.soft, f.d.closed ?? [], ''],
          ];
          const cols = r.w < 520 ? 2 : 4,
            cw = (r.w - (cols - 1) * 12) / cols,
            ch = cols === 2 ? r.h / 2 - 6 : r.h,
            fit = Math.max(1, Math.floor((ch - 44) / 34));
          groups.forEach(([label, color, items, arrow], gi) => {
            const gx = r.x + (gi % cols) * (cw + 12),
              gy = r.y + Math.floor(gi / cols) * (ch + 12);
            text(
              [
                { text: String(items.length), options: { fontSize: PT(22), bold: true, color: hex(color) } },
                { text: `  ${label}`, options: { fontSize: PT(TYPE.small), color: hex(INK.soft) } },
              ],
              { x: gx, y: gy, w: cw, h: 28 },
              { valign: 'bottom' },
            );
            rect({ x: gx, y: gy + 30, w: cw, h: 2 }, color);
            const runs = items.slice(0, fit).flatMap((it): Run[] => [
              { text: it.title, options: { bold: true, breakLine: true } },
              {
                text: `${it.ref}${it.from !== null && it.to !== null && it.from !== it.to ? ` · ${arrow} ${it.from} → ${it.to}` : it.to !== null ? ` · ${it.to}` : ''}`,
                options: { color: hex(INK.faint), breakLine: true },
              },
            ]);
            if (items.length > fit)
              runs.push({
                text: `+${items.length - fit}`,
                options: { color: hex(INK.faint), breakLine: false },
              });
            if (runs.length) text(runs, { x: gx, y: gy + 38, w: cw, h: ch - 38 }, { fontSize: PT(TYPE.label) });
          });
          break;
        }
        case 'kpis': {
          const per = tilesPerRow(r.w),
            tw = (r.w - (per - 1) * 12) / per;
          const rows = placed.to < 0 ? f.d.rows : f.d.rows.slice(placed.from * per, placed.to * per);
          if (!rows.length) {
            hint(tr(lang, 'No key figures chosen', 'Keine Kennzahlen gewählt'));
            break;
          }
          const tone: Record<string, string> = { good: INK.good, warn: INK.warn, bad: INK.bad };
          rows.forEach((k, i) => {
            const tr_ = {
              x: r.x + (i % per) * (tw + 12),
              y: r.y + Math.floor(i / per) * (KPI_TILE.h + 12),
              w: tw,
              h: KPI_TILE.h,
            };
            rect(tr_, '#ffffff', { line: { color: hex(INK.line), width: 0.75 } });
            slide.addShape(pptx.ShapeType.ellipse, {
              ...box({ x: tr_.x + 10, y: tr_.y + 14, w: 8, h: 8 }),
              fill: { color: hex(tone[k.status] ?? INK.faint) },
              line: { color: 'FFFFFF', width: 0 },
            });
            text(
              k.name,
              { x: tr_.x + 24, y: tr_.y + 9, w: tw - 34, h: 18 },
              { fontSize: PT(TYPE.small), color: hex(INK.soft), fit: 'shrink' },
            );
            text(
              fmtNumber(k.value, k.decimals, k.unit),
              { x: tr_.x + 10, y: tr_.y + 30, w: tw - 20, h: 36 },
              { fontSize: PT(26), bold: true, valign: 'middle' },
            );
            text(
              `${k.target !== null ? `${tr(lang, 'Target', 'Ziel')} ${fmtNumber(k.target, k.decimals, k.unit)}` : ''}${k.previous !== null && k.value !== null ? `${k.target !== null ? ' · ' : ''}${tr(lang, 'before', 'vorher')} ${fmtNumber(k.previous, k.decimals, k.unit)}` : ''}`,
              { x: tr_.x + 10, y: tr_.y + 70, w: tw - 20, h: 30 },
              { fontSize: PT(TYPE.label), color: hex(INK.faint) },
            );
          });
          break;
        }
        case 'maturity': {
          const d = f.d;
          const rows = d.rows ?? [];
          if (!rows.length) {
            hint('–');
            break;
          }
          const head = 46,
            rh = Math.max(20, Math.min(40, (r.h - head) / rows.length)),
            max = d.max || 4,
            lw = Math.min(170, r.w * 0.34);
          const delta = d.average !== null && d.previous !== null ? d.average - d.previous : null;
          text(
            [
              { text: fmtNumber(d.average, 1), options: { fontSize: PT(30), bold: true } },
              { text: `  / ${max}`, options: { fontSize: PT(TYPE.small), color: hex(INK.faint) } },
              ...(delta !== null
                ? [
                    {
                      text: `   ${delta > 0 ? '▲' : delta < 0 ? '▼' : '='} ${fmtNumber(Math.abs(delta), 1)}`,
                      options: {
                        fontSize: PT(TYPE.small),
                        bold: true,
                        color: hex(delta > 0 ? INK.good : delta < 0 ? INK.bad : INK.faint),
                      },
                    },
                  ]
                : []),
              ...(d.target !== null
                ? [
                    {
                      text: `     ${tr(lang, 'Target', 'Ziel')} ${fmtNumber(d.target, 1)}`,
                      options: { fontSize: PT(TYPE.small), color: hex(INK.soft) },
                    },
                  ]
                : []),
            ],
            { x: r.x, y: r.y, w: r.w, h: head - 8 },
            { valign: 'middle' },
          );
          rows.slice(0, Math.floor((r.h - head) / rh)).forEach((row, i) => {
            const y = r.y + head + i * rh,
              bx = r.x + lw + 8,
              bw = r.w - lw - 8 - 44;
            text(
              `${row.code}  ${row.title}`,
              { x: r.x, y, w: lw, h: rh },
              { fontSize: PT(TYPE.small), valign: 'middle', fit: 'shrink' },
            );
            rect({ x: bx, y: y + rh / 2 - 4, w: bw, h: 8 }, INK.wash);
            if (row.average)
              rect({ x: bx, y: y + rh / 2 - 4, w: Math.max(4, bw * Math.min(1, row.average / max)), h: 8 }, accent);
            if (row.target !== null)
              rect({ x: bx + bw * Math.min(1, row.target / max) - 1, y: y + rh / 2 - 7, w: 2, h: 14 }, INK.text);
            text(
              fmtNumber(row.average, 1),
              { x: bx + bw + 4, y, w: 40, h: rh },
              { fontSize: PT(TYPE.small), bold: true, align: 'right', valign: 'middle' },
            );
          });
          break;
        }
        case 'assurance': {
          const d = f.d;
          // Confirmations of policies are a table, written above.
          if (d.kind === 'acknowledgements') break;
          if (d.kind === 'gaps') {
            const c: Partial<Record<string, number>> = d.counts ?? {};
            text(
              [
                ['high', tr(lang, 'Serious', 'Schwer'), INK.bad],
                ['medium', tr(lang, 'Medium', 'Mittel'), INK.warn],
                ['low', tr(lang, 'Minor', 'Gering'), INK.soft],
              ]
                .flatMap(([k, label, color]): Run[] => [
                  { text: `${c[k] ?? 0} `, options: { fontSize: PT(24), bold: true, color: hex(color) } },
                  { text: `${label}     `, options: { fontSize: PT(TYPE.label), color: hex(INK.soft) } },
                ])
                .concat(
                  d.asOf
                    ? [{ text: asOfNote(lang, d.asOf), options: { fontSize: PT(TYPE.label), color: hex(INK.faint) } }]
                    : [],
                ),
              { ...r, h: 40 },
              { valign: 'middle' },
            );
            const items = (d.rows ?? []).slice(0, Math.max(0, Math.floor((r.h - 56) / 32)));
            if (items.length)
              text(
                items.flatMap((it, i): Run[] => [
                  { text: `${it.ref} ${it.title}`, options: { bold: true, breakLine: true } },
                  { text: it.text, options: { color: hex(INK.soft), breakLine: i < items.length - 1 } },
                ]),
                { x: r.x, y: r.y + 48, w: r.w, h: r.h - 48 },
                { fontSize: PT(TYPE.label) },
              );
            break;
          }
          const counts: Partial<Record<string, number>> = d.counts ?? {},
            total = d.applicable || 0;
          if (!total) {
            hint('–');
            break;
          }
          const keys: [string, string, string, string][] = [
            ['proven', 'Proven', 'Belegt', '#15803d'],
            ['stale', 'Evidence expired', 'Nachweis abgelaufen', '#d97706'],
            ['failed', 'Test failed', 'Prüfung nicht bestanden', '#b91c1c'],
            ['missing', 'No evidence', 'Kein Nachweis', '#a1a1aa'],
          ];
          const top = r.y + Math.max(0, (r.h - 96) / 2);
          text(
            [
              {
                text: `${Math.round(((counts.proven ?? 0) / total) * 100)}%`,
                options: { fontSize: PT(34), bold: true },
              },
              {
                text: `   ${counts.proven ?? 0} / ${total}`,
                options: { fontSize: PT(TYPE.small), color: hex(INK.soft) },
              },
            ],
            { x: r.x, y: top, w: r.w, h: 42 },
            { valign: 'middle' },
          );
          let x = r.x;
          for (const [k, , , color] of keys) {
            const w = (r.w * (counts[k] ?? 0)) / total;
            if (w > 0) {
              rect({ x, y: top + 50, w: Math.max(2, w - 2), h: 12 }, color);
              x += w;
            }
          }
          text(
            keys.map(([k, en, de]) => `${tr(lang, en, de)} ${counts[k] ?? 0}`).join('   ·   '),
            { x: r.x, y: top + 70, w: r.w, h: 30 },
            { fontSize: PT(TYPE.label), color: hex(INK.soft) },
          );
          break;
        }
      }
      if (placed.more && ['text', 'field', 'kpis'].includes(b.type))
        text(
          more(f.type === 'kpis' ? f.d.rows.length - placed.to * tilesPerRow(r.w) : placed.more),
          { x: r.x, y: outer.y + outer.h - pad - 14, w: r.w, h: 14 },
          { fontSize: PT(TYPE.label), color: hex(INK.faint) },
        );
    }
  }
  await pptx.writeFile({ fileName: `${name}.pptx` });
}
