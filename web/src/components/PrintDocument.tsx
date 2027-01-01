import { useEffect, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { ModuleDef, Rec } from '../api';
import { productName } from '../branding';
import { documentParts, type DocumentContent } from '../documentText';
import { L, t, fmtDate } from '../i18n';
import { useApp } from '../app-context';
import { today } from '../day';
import { Markdown } from './ui';

export type PrintedDocument = DocumentContent & {
  title: string;
  version: string;
  /** What the paper may be used for: only a version in force carries no remark. */
  state: 'draft' | 'review' | 'current' | 'superseded' | 'withdrawn';
  approvedBy: string | null;
  effectiveFrom: string | null;
  changeNote?: string;
};

const REMARK: Record<PrintedDocument['state'], string> = {
  draft: 'Draft, not approved',
  review: 'In review, not approved',
  current: '',
  superseded: 'Superseded. A newer version is in force.',
  withdrawn: 'Withdrawn. No longer in force.',
};

/**
 * A text as a CSS string. Everything but letters, digits and the space is written as its code point, so that what
 * somebody typed as a version number or a title cannot end the string.
 */
export const cssString = (s: string): string =>
  `"${s.replace(/[^\p{L}\p{N} ]/gu, (c) => `\\${c.codePointAt(0)!.toString(16)} `)}"`;

const MARGIN_LOGO = { width: 160, height: 28 };
/**
 * The logo as the margin of a page can take it. There an image has its own size, which can be any, so it is put into
 * a frame that has the size wanted and the proportions (width by height) of the logo.
 */
const framed = (logo: string, ratio: number): string => {
  const width = Math.round(Math.min(MARGIN_LOGO.width, MARGIN_LOGO.height * ratio));
  const height = Math.round(Math.min(MARGIN_LOGO.height, MARGIN_LOGO.width / ratio));
  const src = logo.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><image href="${src}" width="${width}" height="${height}"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, '%27')}")`;
};

/**
 * A controlled document as it goes on paper, or into a PDF: a head with the logo and what the document is, then its
 * text. It is always there and shown only when printing, so the button and the print command of the browser give the
 * same. Nothing else of the page is printed: not the app, and not a dialog that is open.
 *
 * The line at the top of the following pages and the page numbers stand in the margins of the page. Chrome and Edge
 * draw them, Firefox and Safari do not; there the first page still says all of it, and the print dialog can number
 * the pages.
 */
export function PrintDocument({ rec, mod, doc }: { rec: Rec; mod: ModuleDef; doc: PrintedDocument }) {
  const { branding, orgName } = useApp();
  const [day, setDay] = useState(today);
  const [ratio, setRatio] = useState(MARGIN_LOGO.width / MARGIN_LOGO.height);
  const org = orgName || productName(branding);
  const name = [rec.ref, doc.title, doc.version].filter(Boolean).join(' ');
  useEffect(() => {
    let before = '';
    const start = () => {
      // The page may have been open since yesterday.
      flushSync(() => setDay(today()));
      // The browser proposes the title of the page as the name of the PDF.
      before = document.title;
      document.title = name;
    };
    const end = () => {
      document.title = before;
    };
    window.addEventListener('beforeprint', start);
    window.addEventListener('afterprint', end);
    return () => {
      window.removeEventListener('beforeprint', start);
      window.removeEventListener('afterprint', end);
    };
  }, [name]);

  const { facts, parts } = documentParts(mod, doc);
  const kind = facts.find((f) => f.key === (mod.controlled?.typeField ?? 'kind'));
  const review = rec.data.review_date;
  const about: [string, string | null | undefined][] = [
    [t('Reference'), rec.ref],
    [t('Version'), doc.version],
    [t('In force from'), doc.effectiveFrom && fmtDate(doc.effectiveFrom)],
    [t('Approved by'), doc.approvedBy],
    [t('Owner'), rec.owner?.name],
    [t('Next review'), doc.state === 'current' && typeof review === 'string' ? fmtDate(review) : null],
    ...facts.filter((f) => f !== kind).map((f): [string, string] => [f.label, f.value]),
    [t('Change note'), doc.changeNote],
  ];
  const printed = `${t('Printed on')} ${fmtDate(day)}`;
  const line = [rec.ref, doc.version && `${t('Version')} ${doc.version}`].filter(Boolean).join(' · ');
  const text = (s: string) => `content: ${s}; font: 8pt Inter, Helvetica, Arial, sans-serif; color: #52525b;`;
  return createPortal(
    <div className="document-print" lang={document.documentElement.lang}>
      <style>{`@media print {
        @page {
          margin: 24mm 18mm 20mm;
          @top-left { ${branding.logo ? `content: ${framed(branding.logo, ratio)};` : text(cssString(org))} }
          @top-right { ${text(cssString([line, t(REMARK[doc.state])].filter(Boolean).join(' · ')))} }
          @bottom-left { ${text(cssString(`${printed}. ${t('Check which version is in force before you use it.')}`))} }
          @bottom-right { ${text(`${cssString(`${t('Page')} `)} counter(page) ${cssString(` ${t('of')} `)} counter(pages)`)} }
        }
        @page :first { margin-top: 16mm; @top-left { content: none; } @top-right { content: none; } }
        html, body { background: #fff !important; }
        body > :not(.document-print) { display: none !important; }
        .document-print { display: block !important; }
      }`}</style>
      <header>
        {branding.logo ? (
          <img
            src={branding.logo}
            alt=""
            onLoad={(e) => {
              const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
              if (w && h) setRatio(w / h);
            }}
          />
        ) : (
          <span />
        )}
        <span>{org}</span>
      </header>
      <p className="kind">{kind?.value ?? L(mod.label)}</p>
      <h1>{doc.title}</h1>
      {REMARK[doc.state] && <p className="remark">{t(REMARK[doc.state])}</p>}
      <dl>
        {about
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
      </dl>
      {parts.map((p) => (
        <section key={p.key} className={p.key === 'summary' ? 'lead' : undefined}>
          {p.label && <h2>{p.label}</h2>}
          {p.markdown ? <Markdown text={p.text} /> : <p className="plain">{p.text}</p>}
        </section>
      ))}
      <footer>
        {printed}. {t('The version in force is at')} {`${window.location.origin}/r/${rec.ref}`}
      </footer>
    </div>,
    document.body,
  );
}
