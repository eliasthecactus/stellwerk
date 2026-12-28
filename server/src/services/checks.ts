/**
 * "What is missing" checks. Plain rules that look at a record together with its links, evidence, mappings and
 * campaigns, and name what an auditor would ask about. They need no AI connection.
 */
import { addMonths, dayOf, today } from '../day.js';
import { all, parse } from '../db.js';
import { moduleMap, modules, type Label, type ModuleDef } from '../modules.js';
import { deadlinesOf } from './deadlines.js';
import { d3State } from './integrations.js';
import { sameVersion, versionIntact, type VersionRow } from './documents.js';
import { visibleSql, type RecData, type Viewer } from './records.js';
import { acceptanceIndex, effectiveScore } from './riskAcceptance.js';
import { changedSinceSignOff } from './privacy.js';
import { continuityIndex } from './continuity.js';
import { getSettings } from './settings.js';
import type { ExternalRefRow, LinkRow, RecordRow } from '../rows.js';

export type Severity = 'high' | 'medium' | 'low';
export type Finding = { code: string; severity: Severity; message: Label };
/**
 * The fields the rules compare, over all registers: a key such as `type` or `kind` means the one of the register the
 * rule is for. Every other field is only looked at for being empty or for one value. The `!` on some of them stands
 * for one of two things: `empty` was asked first, or the field may be missing and `includes` then finds nothing.
 */
type Fields = RecData & {
  access_review?: string;
  collected_on?: string;
  contract_end?: string;
  criticality?: string;
  fdpic_consultation?: string;
  kind?: string;
  last_assessment?: string;
  next_test?: string;
  relevance?: string;
  result?: string;
  risk_level?: string;
  severity?: string;
  type?: string;
  valid_until?: string;
};
type StoredRow = Pick<
  RecordRow,
  'id' | 'module' | 'ref' | 'title' | 'status' | 'owner_id' | 'data' | 'created_at' | 'updated_at'
>;
type Row = Omit<StoredRow, 'data'> & { data: Fields };
type LinkBrief = { id: string; relation: string; module: string; status: string };
type RefBrief = {
  source: string;
  kind: string;
  title: string;
  role: string | null;
  gone: boolean;
  meta: Record<string, string>;
};
type Ctx = {
  appetite: number;
  high: number;
  protectionHigh: number;
  accepted: ReturnType<typeof acceptanceIndex>;
  today: string;
  links: Map<string, LinkBrief[]>;
  mapped: Set<string>;
  campaigns: Set<string>;
  documents: Set<string>;
  answered: Set<string>;
  refs: Map<string, RefBrief[]>;
  maxExceptionMonths: number;
  /** Per controlled document: the version in force, whether every published version is intact, and since when a revision runs. */
  docs: Map<string, { current: VersionRow | null; broken: string[]; revisionSince: string | null; published: number }>;
  acked: Set<string>;
  /** Data protection: DPIAs with a sign-off in force, sensitive processing activities, suppliers with personal data never assessed. */
  signed: Set<string>;
  sensitive: Set<string>;
  unassessed: Set<string>;
  /** Continuity: plans designed too slowly for a process they cover (with its refs), plans with a held exercise. */
  continuity: ReturnType<typeof continuityIndex>;
  /** Campaigns: trainings ever assigned, assets with a review running, open removals of closed reviews per asset, the completion threshold. */
  assigned: Set<string>;
  reviewing: Set<string>;
  removalsAfterClose: Map<string, number>;
  completionThreshold: number;
  /** Vulnerabilities: those with an exception in force, those with a host that matches an asset, open critical ones per asset. */
  vulnAccepted: Set<string>;
  mappedVulns: Set<string>;
  criticalVulns: Map<string, number>;
};

const L = (en: string, de: string): Label => ({ en, de });
const date = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const empty = (v: unknown) => v === null || v === undefined || String(v).trim() === '';
const monthsBetween = (a: string, b: string) =>
  (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 +
  Number(b.slice(5, 7)) -
  Number(a.slice(5, 7)) -
  (Number(b.slice(8, 10)) < Number(a.slice(8, 10)) ? 1 : 0);
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v);
/** "3", "v3" and "3.0" are the same version. */
const titles = (docs: RefBrief[]) => docs.map((d) => `"${d.title}"`).join(', ');
const d3Documents = (r: Row, c: Ctx) =>
  (c.refs.get(r.id) ?? []).filter((x) => x.source === 'd3' && x.kind === 'document');

export function buildContext(): Ctx {
  const links = new Map<string, LinkBrief[]>();
  const push = (id: string, l: LinkBrief) => {
    if (!links.has(id)) links.set(id, []);
    links.get(id)!.push(l);
  };
  for (const l of all<
    Pick<LinkRow, 'a_id' | 'b_id' | 'relation'> & { am: string; ast: string; bm: string; bst: string }
  >(
    `SELECT l.a_id, l.b_id, l.relation, a.module AS am, a.status AS ast, b.module AS bm, b.status AS bst FROM links l
     JOIN records a ON a.id = l.a_id JOIN records b ON b.id = l.b_id WHERE a.deleted_at IS NULL AND b.deleted_at IS NULL`,
  )) {
    push(l.a_id, { id: l.b_id, relation: l.relation, module: l.bm, status: l.bst });
    push(l.b_id, { id: l.a_id, relation: l.relation, module: l.am, status: l.ast });
  }
  const ids = (sql: string, ...params: string[]) => new Set(all<{ id: string }>(sql, ...params).map((r) => r.id));
  const refs = new Map<string, RefBrief[]>();
  for (const r of all<Pick<ExternalRefRow, 'record_id' | 'source' | 'kind' | 'title' | 'role' | 'gone_at' | 'meta'>>(
    'SELECT record_id, source, kind, title, role, gone_at, meta FROM external_refs',
  )) {
    if (!refs.has(r.record_id)) refs.set(r.record_id, []);
    refs.get(r.record_id)!.push({
      source: r.source,
      kind: r.kind,
      title: r.title,
      role: r.role,
      gone: !!r.gone_at,
      meta: parse(r.meta, {}),
    });
  }
  return {
    appetite: getSettings().risk.appetite,
    high: getSettings().risk.method.high,
    protectionHigh: Math.max(2, getSettings().risk.protection.length - 1),
    accepted: acceptanceIndex(),
    today: today(),
    links,
    mapped: ids('SELECT DISTINCT control_id AS id FROM requirement_controls'),
    campaigns: ids('SELECT DISTINCT policy_id AS id FROM ack_campaigns'),
    documents: ids('SELECT record_id AS id FROM attachments UNION SELECT record_id AS id FROM external_refs'),
    answered: ids(
      "SELECT DISTINCT record_id AS id FROM form_requests WHERE status = 'submitted' AND record_id IS NOT NULL",
    ),
    refs,
    maxExceptionMonths: getSettings().exceptions.maxMonths,
    docs: documentIndex(),
    continuity: continuityIndex(),
    assigned: new Set(
      all<{ id: string }>(
        "SELECT DISTINCT record_id AS id FROM campaigns WHERE kind = 'training' AND status != 'draft' AND record_id IS NOT NULL",
      ).map((r) => r.id),
    ),
    reviewing: new Set(
      all<{
        id: string;
      }>(`SELECT DISTINCT COALESCE(c.record_id, j.value) AS id FROM campaigns c LEFT JOIN json_each(json_extract(c.options, '$.assets')) j
      WHERE c.kind = 'access_review' AND c.status IN ('draft', 'active')`).map((r) => r.id),
    ),
    removalsAfterClose: new Map(
      all<{
        id: string;
        n: number;
      }>(`SELECT json_extract(i.subject, '$.asset.id') AS id, COUNT(*) AS n FROM campaign_items i JOIN campaigns c ON c.id = i.campaign_id
      JOIN records t ON t.id = i.task_id WHERE c.kind = 'access_review' AND c.status = 'closed' AND t.deleted_at IS NULL AND t.status NOT IN ('done', 'cancelled') GROUP BY 1`).map(
        (r) => [r.id, r.n],
      ),
    ),
    completionThreshold: getSettings().training.completionThreshold,
    vulnAccepted: ids(
      `SELECT DISTINCT CASE WHEN e.id = l.a_id THEN l.b_id ELSE l.a_id END AS id FROM links l JOIN records e ON e.id IN (l.a_id, l.b_id)
      WHERE l.relation = 'exempts' AND e.module = 'exceptions' AND e.deleted_at IS NULL AND e.status = 'approved' AND COALESCE(json_extract(e.data, '$.valid_until'), '9999') >= ?`,
      today(),
    ),
    mappedVulns: ids(
      'SELECT DISTINCT record_id AS id FROM vuln_findings WHERE record_id IS NOT NULL AND asset_record_id IS NOT NULL',
    ),
    criticalVulns: new Map(
      all<{ id: string; n: number }>(
        `SELECT a.id, COUNT(DISTINCT v.id) AS n FROM records v JOIN records a ON a.module = 'assets' AND a.deleted_at IS NULL AND (
         a.id IN (SELECT CASE WHEN l.a_id = v.id THEN l.b_id ELSE l.a_id END FROM links l WHERE l.a_id = v.id OR l.b_id = v.id)
         OR a.id IN (SELECT asset_record_id FROM vuln_findings f WHERE f.record_id = v.id AND f.state != 'fixed'))
       WHERE v.module = 'vulnerabilities' AND v.deleted_at IS NULL AND v.status IN ('open', 'in_progress', 'reopened') AND json_extract(v.data, '$.severity') = 'critical' GROUP BY a.id`,
      ).map((r) => [r.id, r.n]),
    ),
    signed: ids(
      "SELECT DISTINCT record_id AS id FROM decisions WHERE kind = 'dpia.signed' AND revoked_at IS NULL AND record_id IS NOT NULL",
    ),
    sensitive: ids(
      "SELECT id FROM records WHERE module = 'processing_activities' AND deleted_at IS NULL AND status != 'retired' AND json_extract(data, '$.sensitive') = 1",
    ),
    unassessed: ids(
      "SELECT id FROM records WHERE module = 'suppliers' AND deleted_at IS NULL AND status != 'offboarded' AND json_extract(data, '$.data_access') = 'personal' AND COALESCE(json_extract(data, '$.last_assessment'), '') = ''",
    ),
    // The version in force, or an earlier one since the last major version, was sent for acknowledgement.
    acked: ids(`SELECT v.record_id AS id FROM document_versions v WHERE v.state = 'current' AND EXISTS (
      SELECT 1 FROM ack_campaigns c JOIN document_versions cv ON cv.id = c.version_id WHERE cv.record_id = v.record_id AND cv.created_at >= COALESCE(
        (SELECT MAX(m.created_at) FROM document_versions m WHERE m.record_id = v.record_id AND m.major = 1 AND m.created_at <= v.created_at), v.created_at))`),
  };
}

function documentIndex(): Ctx['docs'] {
  const out: Ctx['docs'] = new Map();
  const get = (id: string) => {
    if (!out.has(id)) out.set(id, { current: null, broken: [], revisionSince: null, published: 0 });
    return out.get(id)!;
  };
  for (const v of all<VersionRow>('SELECT * FROM document_versions')) {
    const d = get(v.record_id);
    d.published++;
    if (v.state === 'current') d.current = v;
    if (!versionIntact(v)) d.broken.push(v.version || '?');
  }
  for (const a of all<{ id: string; ts: string }>(
    "SELECT entity_id AS id, MAX(ts) AS ts FROM audit_log WHERE action IN ('document.revision_started', 'document.approved') GROUP BY entity_id",
  ))
    get(a.id).revisionSince = a.ts;
  return out;
}

const daysSince = (ts: string, today: string) => Math.floor((Date.parse(today) - Date.parse(dayOf(ts))) / 86_400_000);

/** Rules for every controlled document (document control). */
function documentRules(r: Row, c: Ctx, add: (code: string, severity: Severity, en: string, de: string) => void): void {
  const d = c.docs.get(r.id);
  if (d?.broken.length)
    add(
      'document.seal_broken',
      'high',
      `The stored text of version ${d.broken.join(', ')} no longer matches its approval.`,
      `Der gespeicherte Text der Version ${d.broken.join(', ')} stimmt nicht mehr mit ihrer Freigabe überein.`,
    );
  if (r.status === 'retired') return;
  if (!d?.published && r.status === 'draft' && daysSince(r.created_at, c.today) > 90)
    add(
      'document.never_published',
      'low',
      'In draft for more than 90 days and never published.',
      'Seit über 90 Tagen im Entwurf und nie veröffentlicht.',
    );
  if (
    d?.current &&
    (r.status === 'draft' || r.status === 'review') &&
    d.revisionSince &&
    daysSince(d.revisionSince, c.today) > 60
  ) {
    add(
      'document.revision_stuck',
      'low',
      `A revision has been open for more than 60 days; version ${d.current.version} is still in force.`,
      `Eine Überarbeitung ist seit über 60 Tagen offen; in Kraft ist weiterhin Version ${d.current.version}.`,
    );
  }
}

const RULES: Record<
  string,
  (
    r: Row,
    c: Ctx,
    has: (module: string, relation?: string) => boolean,
    add: (code: string, severity: Severity, en: string, de: string) => void,
  ) => void
> = {
  assets(r, c, has, add) {
    const d = r.data;
    if (r.status === 'retired') return;
    if (empty(d.classification))
      add('asset.classification', 'low', 'No classification is set.', 'Es ist keine Klassifizierung gesetzt.');
    if ([d.confidentiality, d.integrity, d.availability].every(empty))
      add('asset.protection', 'low', 'The protection needs are not rated.', 'Der Schutzbedarf ist nicht bewertet.');
    if ([d.confidentiality, d.integrity, d.availability].some((v) => Number(v) >= c.protectionHigh) && !has('risks'))
      add(
        'asset.no_risk',
        'medium',
        'High protection need, but no risk is linked.',
        'Hoher Schutzbedarf, aber kein Risiko verknüpft.',
      );
    const below = (
      [
        ['confidentiality', 'Confidentiality', 'Vertraulichkeit'],
        ['integrity', 'Integrity', 'Integrität'],
        ['availability', 'Availability', 'Verfügbarkeit'],
      ] as const
    ).filter(([k]) => !empty(d[k]) && !empty(d[`derived_${k}`]) && Number(d[k]) < Number(d[`derived_${k}`]));
    const highNeed = [d.confidentiality, d.integrity, d.derived_confidentiality].some(
      (v) => Number(v) >= c.protectionHigh,
    );
    if (
      ['quarterly', 'half_yearly', 'yearly'].includes(d.access_review!) &&
      isDay(d.next_access_review) &&
      d.next_access_review < c.today &&
      !c.reviewing.has(r.id)
    ) {
      add(
        'asset.access_review_overdue',
        highNeed ? 'high' : 'medium',
        `The access review was due on ${date(d.next_access_review)}.`,
        `Die Zugriffsüberprüfung war am ${date(d.next_access_review)} fällig.`,
      );
    }
    if (
      ['application', 'service'].includes(d.type!) &&
      Number(d.confidentiality ?? d.derived_confidentiality) >= c.protectionHigh &&
      (empty(d.access_review) || d.access_review === 'none')
    ) {
      add(
        'asset.access_review_missing',
        'medium',
        'High confidentiality, but no access review cycle is set (A.5.18).',
        'Hohe Vertraulichkeit, aber kein Zyklus für die Zugriffsüberprüfung gesetzt (A.5.18).',
      );
    }
    const critical = c.criticalVulns.get(r.id);
    if (critical && highNeed)
      add(
        'asset.critical_vulns',
        'high',
        `High protection need, and ${critical} critical vulnerability(ies) are open.`,
        `Hoher Schutzbedarf, und ${critical} kritische Schwachstellen sind offen.`,
      );
    const removals = c.removalsAfterClose.get(r.id);
    if (removals)
      add(
        'asset.access_removals_open',
        'high',
        `${removals} access removal(s) or change(s) from a closed review are not done.`,
        `${removals} Entzüge oder Änderungen von Zugriffen aus einer abgeschlossenen Überprüfung sind nicht erledigt.`,
      );
    if (below.length && empty(d.protection_note))
      add(
        'asset.below_derived',
        'medium',
        `${below.map((b) => b[1]).join(', ')} set lower than derived from what depends on the asset, without a reason.`,
        `${below.map((b) => b[2]).join(', ')} tiefer gesetzt als abgeleitet aus dem, was vom Asset abhängt, ohne Begründung.`,
      );
  },
  risks(r, c, has, add) {
    const d = r.data;
    if (r.status === 'closed') return;
    if (empty(d.treatment) && r.status !== 'identified')
      add('risk.no_treatment', 'medium', 'No treatment has been decided.', 'Es ist keine Behandlung festgelegt.');
    if (d.treatment === 'mitigate' && !has('controls'))
      add(
        'risk.no_control',
        'high',
        'The risk is to be reduced, but no control is linked.',
        'Das Risiko soll reduziert werden, aber es ist kein Control verknüpft.',
      );
    if (d.treatment === 'mitigate' && empty(d.treatment_plan))
      add('risk.no_plan', 'low', 'There is no treatment plan.', 'Es gibt keinen Massnahmenplan.');
    if (Number(d.score) >= c.high && empty(d.residual_score))
      add(
        'risk.no_residual',
        'medium',
        'High risk without a residual rating.',
        'Hohes Risiko ohne Bewertung des Restrisikos.',
      );
    if (!empty(d.residual_score) && Number(d.residual_score) > Number(d.score))
      add(
        'risk.residual_higher',
        'low',
        'The residual risk is rated higher than the inherent risk.',
        'Das Restrisiko ist höher bewertet als das Bruttorisiko.',
      );
    if (d.treatment === 'accept' && Number(d.residual_score ?? d.score) >= c.high)
      add(
        'risk.high_accepted',
        'medium',
        'A high risk is accepted. Check that management has signed this off.',
        'Ein hohes Risiko wird akzeptiert. Prüfen Sie, ob die Geschäftsleitung dies freigegeben hat.',
      );
    if (!has('assets')) add('risk.no_asset', 'low', 'No asset is linked.', 'Es ist kein Asset verknüpft.');
    if (!empty(d.impact) && !empty(d.impact_floor) && Number(d.impact) < Number(d.impact_floor))
      add(
        'risk.impact_below_floor',
        'low',
        `The impact is rated ${d.impact}, below ${d.impact_floor}, which the protection needs of the affected assets suggest.`,
        `Die Auswirkung ist mit ${d.impact} bewertet, tiefer als ${d.impact_floor}, was der Schutzbedarf der betroffenen Assets nahelegt.`,
      );
    if (r.status !== 'identified' && !has('threats') && empty(d.threat))
      add(
        'risk.no_threat',
        'low',
        'The risk is assessed, but no threat is named: link one from the catalogue or describe it.',
        'Das Risiko ist bewertet, aber keine Bedrohung ist genannt: Verknüpfen Sie eine aus dem Katalog oder beschreiben Sie sie.',
      );
  },
  controls(r, c, has, add) {
    const d = r.data;
    const excluded = r.status === 'not_applicable' || d.applicable === false;
    if (excluded) {
      if (empty(d.justification))
        add(
          'control.exclusion',
          'medium',
          'Excluded from the statement of applicability without a justification.',
          'Ohne Begründung von der Erklärung zur Anwendbarkeit ausgenommen.',
        );
      return;
    }
    if (r.status === 'implemented') {
      if (d.assurance === 'failed')
        add('control.test_failed', 'high', 'The last test failed.', 'Die letzte Prüfung wurde nicht bestanden.');
      else if (d.assurance === 'stale')
        add('control.evidence_stale', 'medium', 'The evidence has expired.', 'Der Nachweis ist abgelaufen.');
      else if (d.assurance !== 'proven')
        add(
          'control.no_evidence',
          'medium',
          'Implemented, but there is no evidence.',
          'Umgesetzt, aber ohne Nachweis.',
        );
      if (empty(d.implementation))
        add(
          'control.no_description',
          'low',
          'It is not described how the control is implemented.',
          'Es ist nicht beschrieben, wie das Control umgesetzt ist.',
        );
      if (empty(d.test_frequency))
        add('control.no_test_plan', 'low', 'No test interval is set.', 'Es ist kein Prüfintervall festgelegt.');
    }
    if (!empty(d.next_test) && d.next_test! < c.today)
      add(
        'control.test_overdue',
        'medium',
        `The test has been due since ${d.next_test}.`,
        `Die Prüfung ist seit dem ${date(d.next_test!)} fällig.`,
      );
    if (
      r.status === 'not_started' &&
      (c.links.get(r.id) ?? []).some((l) => l.module === 'risks' && l.relation === 'mitigates' && l.status !== 'closed')
    ) {
      add(
        'control.risk_waiting',
        'high',
        'An open risk relies on this control, but it has not been started.',
        'Ein offenes Risiko stützt sich auf dieses Control, es ist aber nicht begonnen.',
      );
    }
    if (!c.mapped.has(r.id))
      add(
        'control.unmapped',
        'low',
        'Not mapped to a requirement of any framework.',
        'Keiner Anforderung eines Frameworks zugeordnet.',
      );
  },
  evidence(r, c, has, add) {
    if (!has('controls', 'evidence_for'))
      add(
        'evidence.unlinked',
        'medium',
        'Not linked to a control as evidence.',
        'Nicht als Nachweis mit einem Control verknüpft.',
      );
    if (r.status === 'valid' && !c.documents.has(r.id) && empty(r.data.description))
      add(
        'evidence.empty',
        'medium',
        'Neither a description nor a document is attached.',
        'Weder Beschreibung noch Dokument vorhanden.',
      );
    if (r.status !== 'valid') return;
    const docs = d3Documents(r, c);
    const gone = docs.filter((d) => d.gone);
    if (gone.length)
      add(
        'evidence.document_gone',
        'medium',
        `The d.3 document no longer exists: ${titles(gone)}.`,
        `Das d.3-Dokument existiert nicht mehr: ${titles(gone)}.`,
      );
    // Evidence is a dated finding. A document changed after that day no longer shows what was found.
    const changed = docs.filter(
      (d) =>
        !d.gone &&
        isDay(d.meta.modified) &&
        !empty(r.data.collected_on) &&
        dayOf(d.meta.modified) > r.data.collected_on!,
    );
    if (changed.length)
      add(
        'evidence.document_changed',
        'low',
        `The d.3 document was changed after the evidence was collected: ${titles(changed)}.`,
        `Das d.3-Dokument wurde nach der Erhebung des Nachweises geändert: ${titles(changed)}.`,
      );
  },
  policies(r, c, _has, add) {
    const d = r.data;
    if (r.status === 'retired') return;
    if (empty(d.version))
      add('policy.no_version', 'low', 'No version number is set.', 'Es ist keine Versionsnummer gesetzt.');
    const source = (c.refs.get(r.id) ?? []).find((x) => x.role === 'source');
    if (source?.gone)
      add(
        'policy.source_gone',
        'medium',
        `The source document "${source.title}" no longer exists in d.3.`,
        `Das Quelldokument "${source.title}" existiert in d.3 nicht mehr.`,
      );
    else if (source) {
      const theirs = String(source.meta.version ?? '').trim();
      // Compared with the version in force once there is one; before that with the working copy.
      const ours = c.docs.get(r.id)?.current?.version ?? d.version;
      if (theirs && sameVersion(theirs, ours) === false) {
        add(
          'policy.source_version',
          'medium',
          `The source document in d.3 has version ${theirs}, the policy in force ${empty(ours) ? 'none' : ours}.`,
          `Das Quelldokument in d.3 hat die Version ${theirs}, die gültige Richtlinie ${empty(ours) ? 'keine' : ours}.`,
        );
      }
      const state = d3State(source.meta.state);
      if (r.status === 'approved' && (state === 'editing' || state === 'verification'))
        add(
          'policy.source_not_released',
          'low',
          'The policy is approved, but its source document in d.3 is not released.',
          'Die Richtlinie ist freigegeben, ihr Quelldokument in d.3 aber nicht.',
        );
    }
    if (r.status !== 'approved') return;
    if (empty(d.content) && !c.documents.has(r.id))
      add(
        'policy.no_content',
        'medium',
        'Approved, but there is neither a text nor a document.',
        'Freigegeben, aber weder Text noch Dokument vorhanden.',
      );
    if (empty(d.review_date))
      add(
        'policy.no_review',
        'low',
        'No date is set for the next review.',
        'Es ist kein Datum für die nächste Überprüfung gesetzt.',
      );
    if (!c.acked.has(r.id))
      add(
        'policy.no_acknowledgement',
        'low',
        c.campaigns.has(r.id)
          ? 'The version in force has a major change and was not sent for acknowledgement.'
          : 'Never sent for acknowledgement.',
        c.campaigns.has(r.id)
          ? 'Die gültige Version enthält eine wesentliche Änderung und wurde nicht zur Kenntnisnahme versendet.'
          : 'Wurde noch nie zur Kenntnisnahme versendet.',
      );
  },
  incidents(r, c, _has, add) {
    const d = r.data;
    const done = ['resolved', 'closed'].includes(r.status);
    // The register asks for a severity. An incident without one was written past it and does not count as serious.
    const serious = typeof d.severity === 'string' && ['high', 'critical'].includes(d.severity);
    if (!done && serious && !r.owner_id)
      add(
        'incident.no_owner',
        'high',
        'A serious incident has nobody responsible.',
        'Ein schwerer Incident hat keine verantwortliche Person.',
      );
    if (done && empty(d.root_cause))
      add(
        'incident.no_cause',
        serious ? 'medium' : 'low',
        'Resolved without a root cause.',
        'Behoben, ohne dass eine Ursache festgehalten ist.',
      );
    if (done && serious && empty(d.lessons_learned))
      add('incident.no_lessons', 'low', 'No lessons learned are recorded.', 'Es sind keine Erkenntnisse festgehalten.');
    // Linked to a processing activity with sensitive personal data, a data breach is likelier to need a report (DSG Art. 24).
    const sensitiveLinked = (c.links.get(r.id) ?? []).some((l) => c.sensitive.has(l.id));
    if ((d.personal_data === true || sensitiveLinked) && d.authority_notified !== true) {
      if (sensitiveLinked)
        add(
          'incident.notification',
          'high',
          'Sensitive personal data of a linked processing activity is involved. Check whether the FDPIC must be notified and the people concerned informed.',
          'Besonders schützenswerte Personendaten einer verknüpften Bearbeitungstätigkeit sind betroffen. Prüfen Sie, ob der EDÖB benachrichtigt und die Betroffenen informiert werden müssen.',
        );
      else
        add(
          'incident.notification',
          'medium',
          'Personal data is involved. Check whether the authority must be notified.',
          'Personendaten sind betroffen. Prüfen Sie, ob eine Meldung an die Behörde nötig ist.',
        );
    }
    const days = Math.floor((Date.parse(c.today) - Date.parse(r.created_at)) / 86_400_000);
    if (!done && days > 30) add('incident.long_open', 'low', `Open for ${days} days.`, `Seit ${days} Tagen offen.`);
  },
  suppliers(r, c, _has, add) {
    const d = r.data;
    if (r.status === 'offboarded') return;
    const critical = ['high', 'critical'].includes(d.criticality!);
    if (empty(d.criticality))
      add('supplier.no_criticality', 'low', 'The criticality is not rated.', 'Die Kritikalität ist nicht bewertet.');
    if (empty(d.last_assessment) && !c.answered.has(r.id))
      add(
        'supplier.never_assessed',
        critical ? 'high' : 'low',
        critical ? 'A critical supplier that has never been assessed.' : 'Has never been assessed.',
        critical ? 'Ein kritischer Lieferant, der noch nie beurteilt wurde.' : 'Wurde noch nie beurteilt.',
      );
    else if (
      !empty(d.last_assessment) &&
      Date.parse(c.today) - Date.parse(d.last_assessment!) > (critical ? 365 : 730) * 86_400_000
    ) {
      add(
        'supplier.assessment_old',
        'medium',
        `The last assessment dates from ${d.last_assessment}.`,
        `Die letzte Beurteilung stammt vom ${date(d.last_assessment!)}.`,
      );
    }
    if (!empty(d.contract_end) && d.contract_end! < c.today)
      add(
        'supplier.contract_ended',
        'medium',
        `The contract ended on ${d.contract_end}.`,
        `Der Vertrag ist am ${date(d.contract_end!)} abgelaufen.`,
      );
    if (empty(d.contact_email))
      add(
        'supplier.no_contact',
        'low',
        'No contact email, so no questionnaire can be sent.',
        'Keine Kontakt-E-Mail, daher kann kein Fragebogen versendet werden.',
      );
  },
  audits(r, _c, _has, add) {
    if (r.status === 'completed' && empty(r.data.summary))
      add('audit.no_summary', 'low', 'Completed without a summary.', 'Abgeschlossen ohne Zusammenfassung.');
  },
  findings(r, _c, _has, add) {
    const d = r.data;
    if (['verified', 'closed'].includes(r.status)) return;
    if (empty(d.corrective_action))
      add(
        'finding.no_action',
        'medium',
        'No corrective action is defined.',
        'Es ist keine Korrekturmassnahme festgelegt.',
      );
    if (['major', 'minor'].includes(d.type!) && empty(d.root_cause))
      add(
        'finding.no_cause',
        'low',
        'The root cause of the nonconformity is not recorded.',
        'Die Ursache der Abweichung ist nicht festgehalten.',
      );
    if (empty(d.due_date)) add('finding.no_due', 'low', 'No due date is set.', 'Es ist keine Fälligkeit gesetzt.');
  },
  bia(r, _c, _has, add) {
    const d = r.data;
    if (r.status === 'retired') return;
    const critical = ['high', 'critical'].includes(d.criticality!);
    if (d.objectives_met === 'rto_over_mtd')
      add(
        'bia.rto_over_mtd',
        'medium',
        'The RTO is longer than the maximum tolerable downtime.',
        'Die RTO ist länger als die maximal tolerierbare Ausfallzeit.',
      );
    if (critical && d.recovery_proven === 'no_plan')
      add(
        'bia.no_plan',
        'high',
        'A critical process without an approved continuity plan that covers it.',
        'Ein kritischer Prozess ohne freigegebenen Kontinuitätsplan, der ihn abdeckt.',
      );
    if (d.recovery_proven === 'not_met')
      add(
        'bia.not_proven',
        'high',
        `The last exercise did not meet the recovery objectives (RTO ${d.rto_hours ?? '?'} h, achieved ${d.recovery_achieved_rto ?? '?'} h).`,
        `Die letzte Übung hat die Wiederanlaufziele nicht erreicht (RTO ${d.rto_hours ?? '?'} h, erreicht ${d.recovery_achieved_rto ?? '?'} h).`,
      );
    if (critical && d.recovery_proven === 'untested')
      add(
        'bia.not_proven',
        'medium',
        'No exercise has measured whether the recovery objectives are met.',
        'Keine Übung hat gemessen, ob die Wiederanlaufziele erreicht werden.',
      );
    if (critical && d.recovery_proven === 'outdated')
      add(
        'bia.not_proven',
        'medium',
        "The last exercise that proved the recovery is older than the plan's exercise cycle.",
        'Die letzte Übung, die den Wiederanlauf nachgewiesen hat, ist älter als der Übungszyklus des Plans.',
      );
  },
  trainings(r, c, _has, add) {
    const d = r.data;
    if (r.status !== 'active' || d.kind === 'phishing') return;
    if (d.mandatory && !c.assigned.has(r.id))
      add(
        'training.no_campaign',
        'medium',
        'A mandatory training that was never assigned.',
        'Eine obligatorische Schulung, die nie zugewiesen wurde.',
      );
    if (
      typeof d.completion_rate === 'number' &&
      d.completion_rate < c.completionThreshold &&
      (Number(d.overdue_count) > 0 || d.mandatory)
    ) {
      add(
        'training.low_completion',
        'medium',
        `Only ${d.completion_rate} % have completed it (threshold ${c.completionThreshold} %).`,
        `Erst ${d.completion_rate} % haben sie abgeschlossen (Schwelle ${c.completionThreshold} %).`,
      );
    }
  },
  bc_plans(r, c, has, add) {
    const d = r.data;
    if (r.status === 'retired') return;
    const short = c.continuity.short.get(r.id);
    if (short?.length)
      add(
        'plan.capability_short',
        'high',
        `Designed for a slower recovery than ${short.join(', ')} require.`,
        `Auf einen langsameren Wiederanlauf ausgelegt, als ${short.join(', ')} verlangen.`,
      );
    const inForce = c.continuity.inForce.has(r.id);
    if (inForce && !c.continuity.exercised.has(r.id))
      add(
        'plan.never_exercised',
        'medium',
        'The plan is approved but was never exercised.',
        'Der Plan ist freigegeben, wurde aber nie geübt.',
      );
    if (inForce && isDay(d.next_exercise) && d.next_exercise < c.today)
      add(
        'plan.exercise_overdue',
        'medium',
        `The next exercise was due on ${date(d.next_exercise)}.`,
        `Die nächste Übung war am ${date(d.next_exercise)} fällig.`,
      );
    if (!has('bia', 'covers') && d.kind !== 'playbook')
      add(
        'plan.no_process',
        'low',
        'No business impact analysis is linked that the plan covers (relation "covers").',
        'Keine Business-Impact-Analyse verknüpft, die der Plan abdeckt (Beziehung "deckt ab").',
      );
  },
  bc_exercises(r, _c, has, add) {
    const d = r.data;
    if (r.status !== 'held') return;
    if (['failed', 'partly'].includes(d.result!) && !has('corrective_actions'))
      add(
        'exercise.failed_no_action',
        'medium',
        'The exercise did not fully pass, and no corrective action is linked.',
        'Die Übung ist nicht ganz bestanden, und keine Korrekturmassnahme ist verknüpft.',
      );
    if (['restore', 'failover', 'full', 'real_event'].includes(d.kind!) && empty(d.achieved_rto_hours))
      add(
        'exercise.no_measurement',
        'low',
        'The recovery time was not measured.',
        'Die Zeit bis zum Wiederanlauf wurde nicht gemessen.',
      );
    if (empty(d.result))
      add(
        'exercise.no_result',
        'medium',
        'Held, but no result is recorded.',
        'Durchgeführt, aber kein Ergebnis festgehalten.',
      );
    if (!has('bc_plans', 'tests'))
      add(
        'exercise.no_plan',
        'low',
        'Not linked to the plan it tests (relation "tests").',
        'Nicht mit dem getesteten Plan verknüpft (Beziehung "prüft").',
      );
  },
  processing_activities(r, c, has, add) {
    const d = r.data;
    if (r.status === 'retired') return;
    const links = c.links.get(r.id) ?? [];
    if (d.dpia_needed === 'required' && !links.some((l) => l.module === 'dpias' && c.signed.has(l.id)))
      add(
        'processing.dpia_missing',
        'high',
        'A DPIA is required, but no linked DPIA is signed off.',
        'Eine DSFA ist nötig, aber keine verknüpfte DSFA ist abgeschlossen.',
      );
    if (d.abroad === true && empty(d.safeguard))
      add(
        'processing.no_safeguard',
        'high',
        'Personal data goes abroad without a safeguard (DSG Art. 16).',
        'Personendaten gehen ohne Garantie ins Ausland (DSG Art. 16).',
      );
    if (empty(d.retention))
      add(
        'processing.no_retention',
        'medium',
        'It is not said how long the data is kept.',
        'Es ist nicht festgehalten, wie lange die Daten aufbewahrt werden.',
      );
    if (!has('controls') && empty(d.security_measures))
      add(
        'processing.no_measures',
        'medium',
        'No security measures: describe them or link the controls.',
        'Keine Massnahmen zur Datensicherheit: Beschreiben Sie sie oder verknüpfen Sie die Controls.',
      );
    if (links.some((l) => l.module === 'suppliers' && c.unassessed.has(l.id)))
      add(
        'processing.processor_unassessed',
        'medium',
        'A linked supplier with access to personal data was never assessed.',
        'Ein verknüpfter Lieferant mit Zugriff auf Personendaten wurde nie beurteilt.',
      );
  },
  dpias(r, c, _has, add) {
    const d = r.data;
    if (r.status === 'closed') return;
    if (d.residual_risk === 'high' && !['submitted', 'answered'].includes(d.fdpic_consultation!))
      add(
        'dpia.high_without_consultation',
        'high',
        'The residual risk is high, but the FDPIC has not been consulted (DSG Art. 23).',
        'Das Restrisiko ist hoch, aber der EDÖB wurde nicht konsultiert (DSG Art. 23).',
      );
    if (c.signed.has(r.id)) {
      const changed = changedSinceSignOff(r);
      if (changed.length)
        add(
          'dpia.seal_broken',
          'medium',
          `Changed after the sign-off: ${changed.join(', ')}. Sign it off again.`,
          `Nach dem Abschluss geändert: ${changed.join(', ')}. Schliessen Sie sie erneut ab.`,
        );
    }
  },
  exceptions(r, c, has, add) {
    const d = r.data;
    if (['rejected', 'expired', 'revoked', 'closed'].includes(r.status)) return;
    if (!['policies', 'controls', 'vulnerabilities'].some((m) => has(m, 'exempts')))
      add(
        'exception.no_target',
        'medium',
        'Not linked to the policy, control or vulnerability it is about (relation "exempts").',
        'Nicht mit der Richtlinie, dem Control oder der Schwachstelle verknüpft, um die es geht (Beziehung "nimmt aus").',
      );
    if (['high', 'critical'].includes(d.risk_level!) && !has('risks'))
      add(
        'exception.no_risk',
        'medium',
        'A high-risk exception without a linked risk.',
        'Eine Ausnahme mit hohem Risiko ohne verknüpftes Risiko.',
      );
    if (r.status === 'approved' && !empty(d.valid_until) && d.valid_until! < c.today)
      add(
        'exception.expired_in_use',
        'high',
        `Approved, but ended on ${d.valid_until}.`,
        `Genehmigt, aber am ${date(d.valid_until!)} abgelaufen.`,
      );
    const from = isDay(d.valid_from) ? d.valid_from : dayOf(r.created_at);
    if (isDay(d.valid_until) && monthsBetween(from, d.valid_until) > c.maxExceptionMonths)
      add(
        'exception.long',
        'low',
        `Runs for more than ${c.maxExceptionMonths} months.`,
        `Läuft länger als ${c.maxExceptionMonths} Monate.`,
      );
    if (empty(d.compensating))
      add(
        'exception.no_compensation',
        'low',
        'No compensating measures are described.',
        'Es sind keine kompensierenden Massnahmen beschrieben.',
      );
  },
  context_issues(r, _c, has, add) {
    if (r.status === 'closed') return;
    if (empty(r.data.response))
      add(
        'issue.no_response',
        'low',
        'It is not described what the ISMS does about it.',
        'Es ist nicht beschrieben, was das ISMS dagegen tut.',
      );
    if (['high', 'critical'].includes(r.data.relevance!) && !has('risks'))
      add(
        'issue.no_risk',
        'low',
        'A relevant issue without a linked risk.',
        'Ein bedeutendes Thema ohne verknüpftes Risiko.',
      );
  },
  interested_parties(r, _c, _has, add) {
    if (r.status === 'inactive') return;
    if (empty(r.data.needs))
      add(
        'party.no_needs',
        'low',
        'Their needs and expectations are not recorded.',
        'Ihre Bedürfnisse und Erwartungen sind nicht erfasst.',
      );
    if (r.data.addressed === 'not' && empty(r.data.how_addressed))
      add(
        'party.not_addressed',
        'low',
        'Not addressed by the ISMS, without a reason.',
        'Durch das ISMS nicht abgedeckt, ohne Begründung.',
      );
  },
  obligations(r, _c, has, add) {
    const d = r.data;
    if (r.status !== 'applicable') return;
    if (empty(d.compliance) || d.compliance === 'not_assessed')
      add(
        'obligation.not_assessed',
        'medium',
        'Applies, but compliance has not been assessed.',
        'Gilt, aber die Einhaltung ist nicht beurteilt.',
      );
    if (d.compliance === 'not_compliant' && !has('corrective_actions') && !has('risks'))
      add(
        'obligation.not_compliant',
        'high',
        'Not complied with, and neither a corrective action nor a risk is linked.',
        'Nicht eingehalten, und weder eine Korrekturmassnahme noch ein Risiko ist verknüpft.',
      );
    if (!has('controls') && !has('policies'))
      add(
        'obligation.no_measure',
        'low',
        'No control or policy is linked that meets it.',
        'Weder ein Control noch eine Richtlinie ist verknüpft, die sie erfüllt.',
      );
  },
  vulnerabilities(r, c, has, add) {
    const d = r.data;
    if (r.status === 'risk_accepted' && !c.vulnAccepted.has(r.id)) {
      add(
        'vulnerability.accepted_without_exception',
        'high',
        'Marked as risk accepted, but no approved exception in force exempts it.',
        'Als Risiko akzeptiert markiert, aber keine genehmigte und gültige Ausnahme nimmt sie aus.',
      );
    }
    if (r.status === 'false_positive' && empty(d.status_reason))
      add(
        'vulnerability.false_positive_no_reason',
        'low',
        'Marked as a false positive without a reason.',
        'Als False Positive markiert, ohne Begründung.',
      );
    if (!['open', 'in_progress', 'reopened'].includes(r.status)) return;
    if (isDay(d.due_date) && d.due_date < c.today) {
      add(
        'vulnerability.overdue',
        d.severity === 'critical' || d.kev === true ? 'high' : 'medium',
        `Not fixed by its deadline, ${date(d.due_date)}.`,
        `Nicht bis zur Frist am ${date(d.due_date)} behoben.`,
      );
    }
    if (d.kev === true)
      add(
        'vulnerability.kev_open',
        'high',
        'Listed by CISA as exploited in the wild, and still open.',
        'Von CISA als aktiv ausgenutzt gelistet und noch offen.',
      );
    if (!has('assets') && !c.mappedVulns.has(r.id))
      add(
        'vulnerability.no_asset',
        'low',
        'No affected asset is linked, and no host matches an asset.',
        'Kein betroffenes Asset ist verknüpft, und kein Host passt zu einem Asset.',
      );
  },
  tasks(r, _c, _has, add) {
    if (!['done', 'cancelled'].includes(r.status) && empty(r.data.due_date))
      add('task.no_due', 'low', 'No due date is set.', 'Es ist keine Fälligkeit gesetzt.');
  },
};

export function checkRow(r: Row, c: Ctx): Finding[] {
  const mod = moduleMap.get(r.module);
  if (!mod) return [];
  const out: Finding[] = [];
  const add = (code: string, severity: Severity, en: string, de: string) => {
    out.push({ code, severity, message: L(en, de) });
  };
  const has = (module: string, relation?: string) =>
    (c.links.get(r.id) ?? []).some((l) => l.module === module && (!relation || l.relation === relation));
  const open = !mod.closedStatuses.includes(r.status) || r.module === 'controls';
  const excluded = r.module === 'controls' && (r.status === 'not_applicable' || r.data.applicable === false);
  if (open && !excluded && !r.owner_id && r.module !== 'evidence' && r.module !== 'incidents')
    add('owner', 'low', 'Nobody is responsible for this record.', 'Für diesen Eintrag ist niemand verantwortlich.');
  if (open && !excluded) {
    // Vulnerabilities have a rule of their own for their deadline, with the severity that fits.
    for (const key of r.module === 'vulnerabilities' ? ['review_date'] : ['review_date', 'due_date']) {
      const v = r.data[key];
      if (typeof v === 'string' && v && v < c.today && mod.fields.some((f) => f.key === key)) {
        add(
          key === 'review_date' ? 'review_overdue' : 'overdue',
          'medium',
          key === 'review_date' ? `The review has been due since ${v}.` : `Overdue since ${v}.`,
          key === 'review_date' ? `Die Überprüfung ist seit dem ${date(v)} fällig.` : `Seit dem ${date(v)} überfällig.`,
        );
      }
    }
    for (const f of mod.fields)
      if (f.required && !f.computed && empty(r.data[f.key]))
        add(`required.${f.key}`, 'low', `"${f.label.en}" is empty.`, `"${f.label.de}" ist leer.`);
  }
  // The rules know the fields of the built-in registers. A register of the same name made in the interface has others.
  if (!mod.custom) RULES[r.module]?.(r, c, has, add);
  if (mod.controlled) documentRules(r, c, add);
  // Evidence and the source of a policy have their own, stronger rules for this.
  if (r.module !== 'evidence') {
    const gone = d3Documents(r, c).filter((d) => d.gone && d.role !== 'source');
    if (gone.length)
      add(
        'reference.gone',
        'low',
        `A referenced d.3 document no longer exists: ${titles(gone)}.`,
        `Ein verknüpftes d.3-Dokument existiert nicht mehr: ${titles(gone)}.`,
      );
  }
  if (r.module === 'risks' && r.status !== 'closed') {
    const score = effectiveScore(r.data);
    const acc = c.accepted.get(r.id);
    const current = acc?.current(score) ?? false;
    if (c.appetite > 0 && score !== null && score > c.appetite && !current) {
      add(
        'risk.above_appetite',
        'high',
        `The score of ${score} is above the risk appetite of ${c.appetite}, and nobody has accepted the risk.`,
        `Der Risikowert von ${score} liegt über dem Risikoappetit von ${c.appetite}, und niemand hat das Risiko akzeptiert.`,
      );
    } else if (r.status === 'accepted' && !current) {
      add(
        'risk.acceptance_missing',
        'medium',
        acc?.lapsed
          ? 'The acceptance has run out or no longer covers the score.'
          : 'Marked as accepted, but there is no formal acceptance.',
        acc?.lapsed
          ? 'Die Akzeptanz ist abgelaufen oder deckt den Risikowert nicht mehr.'
          : 'Als akzeptiert markiert, aber ohne formelle Akzeptanz.',
      );
    }
  }
  if (r.module === 'incidents') {
    for (const d of deadlinesOf(r)) {
      if (d.state === 'overdue')
        add(
          `incident.deadline.${d.rule}`,
          'high',
          `Reporting deadline passed without a report: ${d.name}.`,
          `Meldefrist ohne Meldung abgelaufen: ${d.name}.`,
        );
      else if (d.state === 'open')
        add(
          `incident.deadline.${d.rule}`,
          'medium',
          `A reporting deadline runs (${Math.max(0, Math.round(d.hoursLeft))} h left): ${d.name}.`,
          `Eine Meldefrist läuft (noch ${Math.max(0, Math.round(d.hoursLeft))} Std.): ${d.name}.`,
        );
    }
  }
  const rank = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

const rowOf = (r: StoredRow): Row => ({ ...r, data: parse<Fields>(r.data, {}) });

export function checkRecord(recordId: string): Finding[] {
  const r = all<StoredRow>(
    'SELECT id, module, ref, title, status, owner_id, data, created_at, updated_at FROM records WHERE id = ? AND deleted_at IS NULL',
    recordId,
  )[0];
  return r ? checkRow(rowOf(r), buildContext()) : [];
}

/** All findings over the registers a user may read, the most serious first. */
export function checkAll(readable: (m: ModuleDef) => boolean, viewer?: Viewer) {
  const vis = viewer ? visibleSql(viewer, '') : { sql: '1 = 1', params: [] };
  const ctx = buildContext();
  const counts = { high: 0, medium: 0, low: 0 };
  const byModule: { module: string; records: number; findings: number; high: number }[] = [];
  const items: {
    record: { id: string; module: string; ref: string; title: string; status: string };
    findings: Finding[];
  }[] = [];
  const system = systemChecks(readable);
  for (const f of system) counts[f.severity]++;
  for (const m of modules.filter(readable)) {
    let n = 0,
      high = 0,
      records = 0;
    for (const raw of all<StoredRow>(
      'SELECT id, module, ref, title, status, owner_id, data, created_at, updated_at FROM records WHERE module = ? AND deleted_at IS NULL AND ' +
        vis.sql +
        ' ORDER BY ref',
      m.key,
      ...vis.params,
    )) {
      const r = rowOf(raw);
      const findings = checkRow(r, ctx);
      if (!findings.length) continue;
      records++;
      n += findings.length;
      for (const f of findings) {
        counts[f.severity]++;
        if (f.severity === 'high') high++;
      }
      items.push({ record: { id: r.id, module: r.module, ref: r.ref, title: r.title, status: r.status }, findings });
    }
    if (n) byModule.push({ module: m.key, records, findings: n, high });
  }
  const rank = (i: (typeof items)[number]) =>
    i.findings[0].severity === 'high' ? 0 : i.findings[0].severity === 'medium' ? 1 : 2;
  items.sort((a, b) => rank(a) - rank(b) || a.record.ref.localeCompare(b.record.ref));
  return { counts, total: counts.high + counts.medium + counts.low, byModule, items, system };
}

/**
 * Checks about the ISMS as a whole: what is missing altogether rather than in one record. Each register is only
 * looked at when the person may read it, so nobody learns from a finding what they may not see.
 */
export function systemChecks(readable: (m: ModuleDef) => boolean = () => true): Finding[] {
  const out: Finding[] = [];
  const add = (code: string, severity: Severity, en: string, de: string) => {
    out.push({ code, severity, message: L(en, de) });
  };
  const may = (key: string) => {
    const m = moduleMap.get(key);
    return !!m && readable(m);
  };
  const count = (key: string, extra = '') =>
    all<{ n: number }>(`SELECT COUNT(*) AS n FROM records WHERE module = ? AND deleted_at IS NULL ${extra}`, key)[0].n;
  if (
    may('policies') &&
    !count(
      'policies',
      "AND json_extract(data, '$.doc_type') = 'scope' AND (status = 'approved' OR (status != 'retired' AND EXISTS (SELECT 1 FROM document_versions v WHERE v.record_id = records.id AND v.state = 'current')))",
    )
  ) {
    add(
      'isms.no_scope',
      'high',
      'There is no approved scope of the ISMS (a policy of the type "ISMS scope").',
      'Es gibt keinen freigegebenen Geltungsbereich des ISMS (eine Richtlinie vom Typ "Geltungsbereich des ISMS").',
    );
  }
  if (may('context_issues') && !count('context_issues'))
    add(
      'isms.no_issues',
      'medium',
      'No internal and external issues are recorded (ISO/IEC 27001, 4.1).',
      'Es sind keine internen und externen Themen erfasst (ISO/IEC 27001, 4.1).',
    );
  if (may('interested_parties') && !count('interested_parties'))
    add(
      'isms.no_parties',
      'medium',
      'No interested parties are recorded (ISO/IEC 27001, 4.2).',
      'Es sind keine interessierten Parteien erfasst (ISO/IEC 27001, 4.2).',
    );
  if (
    may('processing_activities') &&
    !count('processing_activities') &&
    all<{ n: number }>(
      "SELECT COUNT(*) AS n FROM requirements q JOIN frameworks f ON f.id = q.framework_id WHERE f.key = 'revdsg' AND q.assessed_at IS NOT NULL",
    )[0].n
  ) {
    add(
      'isms.no_processing',
      'medium',
      'The DSG is assessed, but no processing activity is recorded (DSG Art. 12).',
      'Das DSG ist bewertet, aber keine Bearbeitungstätigkeit ist erfasst (DSG Art. 12).',
    );
  }
  if (
    may('trainings') &&
    !count(
      'trainings',
      "AND status = 'active' AND json_extract(data, '$.mandatory') = 1 AND json_extract(data, '$.kind') != 'phishing'",
    )
  ) {
    add(
      'isms.no_awareness',
      'high',
      'There is no active mandatory awareness training (ISO/IEC 27001 7.3, A.6.3).',
      'Es gibt keine aktive obligatorische Awareness-Schulung (ISO/IEC 27001 7.3, A.6.3).',
    );
  }
  if (
    may('trainings') &&
    all<{ n: number }>(
      "SELECT COUNT(*) AS n FROM requirements q JOIN frameworks f ON f.id = q.framework_id WHERE f.key = 'nis2' AND q.assessed_at IS NOT NULL",
    )[0].n &&
    !all<{
      n: number;
    }>(
      `SELECT COUNT(*) AS n FROM campaign_items i JOIN campaigns c ON c.id = i.campaign_id JOIN records r ON r.id = c.record_id
      WHERE r.deleted_at IS NULL AND json_extract(r.data, '$.management') = 1 AND i.status = 'completed' AND json_extract(i.result, '$.completed_on') >= ?`,
      addMonths(today(), -12),
    )[0].n
  ) {
    add(
      'isms.no_management_training',
      'medium',
      'NIS 2 is assessed, but nobody completed a training for the management body in the last 12 months (NIS 2 Art. 20 para. 2).',
      'NIS 2 ist bewertet, aber in den letzten 12 Monaten hat niemand eine Schulung für das Leitungsorgan abgeschlossen (NIS 2 Art. 20 Abs. 2).',
    );
  }
  if (may('vulnerabilities') && may('assets')) {
    const hosts = all<{ n: number }>(
      "SELECT COUNT(*) AS n FROM (SELECT 1 FROM vuln_findings WHERE asset_record_id IS NULL AND state != 'fixed' GROUP BY lower(host), ip)",
    )[0].n;
    if (hosts)
      add(
        'isms.unmapped_hosts',
        'low',
        `${hosts} host(s) with open vulnerabilities are not in the asset register (A.5.9).`,
        `${hosts} Hosts mit offenen Schwachstellen sind nicht im Asset-Register (A.5.9).`,
      );
  }
  if (may('obligations') && !count('obligations'))
    add(
      'isms.no_obligations',
      'medium',
      'No legal, regulatory or contractual obligations are recorded (A.5.31).',
      'Es sind keine rechtlichen, regulatorischen oder vertraglichen Verpflichtungen erfasst (A.5.31).',
    );
  const rank = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}
