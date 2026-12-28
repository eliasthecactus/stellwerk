/**
 * Context of the organisation (ISO/IEC 27001, clause 4): the coverage shown on an obligation that names a framework,
 * and a starter list of obligations most Swiss organisations have to look at.
 */
import { all, one } from '../db.js';
import { badRequest, type Actor } from '../http.js';
import { audit } from './audit.js';
import { getFramework } from './frameworks.js';
import { createRecord, getRecord } from './records.js';

/** When the starter list was last compared with the law. Shown with it, so its age is visible. */
export const STARTER_CHECKED = '2026-12-21';

type Starter = {
  title: string;
  kind: string;
  jurisdiction: string;
  reference: string;
  url?: string;
  framework_key?: string;
  summary: string;
};

/** Titles and summaries in our own words. The binding text is the one in the official collection. */
export const STARTER_OBLIGATIONS: Starter[] = [
  {
    title: 'Federal Act on Data Protection (DSG)',
    kind: 'law',
    jurisdiction: 'CH',
    reference: 'SR 235.1',
    framework_key: 'revdsg',
    summary:
      'Processing of personal data: principles, information duties, rights of data subjects, register of processing activities, data protection impact assessment, reporting of breaches to the FDPIC.',
  },
  {
    title: 'Data Protection Ordinance (DSV)',
    kind: 'ordinance',
    jurisdiction: 'CH',
    reference: 'SR 235.11',
    summary:
      'Minimum technical and organisational measures for data security, logging and processing rules, details of the breach report.',
  },
  {
    title: 'Information Security Act (ISG)',
    kind: 'law',
    jurisdiction: 'CH',
    reference: 'SR 128',
    summary:
      'Information security at federal authorities and their suppliers; duty for operators of critical infrastructure to report cyberattacks to the NCSC.',
  },
  {
    title: 'Code of Obligations: keeping of business records',
    kind: 'law',
    jurisdiction: 'CH',
    reference: 'SR 220, Art. 957 to 958f',
    summary:
      'Business records and accounting documents are kept for ten years, so they can be read and are protected against change.',
  },
  {
    title: 'Ordinance on Business Records (GeBüV)',
    kind: 'ordinance',
    jurisdiction: 'CH',
    reference: 'SR 221.431',
    summary:
      'How business records may be kept electronically: integrity, availability, readability and documentation of the archive.',
  },
  {
    title: 'Copyright Act (URG)',
    kind: 'law',
    jurisdiction: 'CH',
    reference: 'SR 231.1',
    summary:
      'Use of software and other works only within the licence; relevant for software asset management (A.5.32).',
  },
  {
    title: 'General Data Protection Regulation (GDPR)',
    kind: 'regulation',
    jurisdiction: 'EU',
    reference: 'Regulation (EU) 2016/679',
    url: 'https://eur-lex.europa.eu/eli/reg/2016/679/oj',
    summary:
      'Applies to a Swiss organisation that offers goods or services to people in the EU or observes their behaviour (Art. 3).',
  },
  {
    title: 'NIS 2 Directive',
    kind: 'regulation',
    jurisdiction: 'EU',
    reference: 'Directive (EU) 2022/2555',
    url: 'https://eur-lex.europa.eu/eli/dir/2022/2555/oj',
    framework_key: 'nis2',
    summary:
      'Cybersecurity risk management and incident reporting for essential and important entities in the EU; relevant for EU subsidiaries and as a supplier of such entities.',
  },
];

/** Adds the obligations of the starter list that are not there yet (same title). Returns how many were added. */
export function importStarter(actor: Actor): { added: number; checked: string } {
  const existing = new Set(
    all<{ title: string }>("SELECT title FROM records WHERE module = 'obligations' AND deleted_at IS NULL").map((r) =>
      r.title.toLowerCase(),
    ),
  );
  const keys = new Set(all<{ key: string }>('SELECT key FROM frameworks').map((f) => f.key));
  let added = 0;
  for (const s of STARTER_OBLIGATIONS) {
    if (existing.has(s.title.toLowerCase())) continue;
    createRecord(
      'obligations',
      {
        title: s.title,
        status: 'identified',
        data: {
          kind: s.kind,
          jurisdiction: s.jurisdiction,
          reference: s.reference,
          url: s.url ?? null,
          summary: s.summary,
          framework_key: s.framework_key && keys.has(s.framework_key) ? s.framework_key : null,
          compliance: 'not_assessed',
        },
      },
      actor,
    );
    added++;
  }
  if (added)
    audit({
      actor,
      action: 'obligations.starter_imported',
      entityType: 'obligations',
      entityId: null,
      summary: `${added} obligations from the starter list (checked ${STARTER_CHECKED})`,
    });
  return { added, checked: STARTER_CHECKED };
}

/** For an obligation that names a framework: how far its requirements are rated, as the frameworks page shows it. */
export function obligationCoverage(recordId: string) {
  const rec = getRecord(recordId, 'obligations');
  const key = typeof rec.data.framework_key === 'string' ? rec.data.framework_key : '';
  if (!key) return null;
  if (!one('SELECT 1 FROM frameworks WHERE key = ?', key))
    throw badRequest(`There is no framework with the key ${key}`);
  const f = getFramework(key);
  return {
    id: f.id,
    key: f.key,
    name: f.name,
    max: f.max,
    applicable: f.stats.applicable,
    assessed: f.stats.assessed,
    average: f.stats.average,
    target: f.stats.target,
    belowTarget: f.stats.belowTarget,
    coverage: f.stats.coverage,
  };
}
