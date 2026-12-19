/**
 * "What is missing" checks. Plain rules that look at a record together with its links, evidence, mappings and
 * campaigns, and name what an auditor would ask about. They need no AI connection.
 */
import { all, parse } from '../db.js';
import { moduleMap, modules, type Label, type ModuleDef } from '../modules.js';
import { deadlinesOf } from './deadlines.js';
import { visibleSql, type Viewer } from './records.js';
import { acceptanceIndex, effectiveScore } from './riskAcceptance.js';
import { getSettings } from './settings.js';

export type Severity = 'high' | 'medium' | 'low';
export type Finding = { code: string; severity: Severity; message: Label };
type Row = { id: string; module: string; ref: string; title: string; status: string; owner_id: string | null; data: Record<string, any>; created_at: string; updated_at: string };
type LinkBrief = { relation: string; module: string; status: string };
type Ctx = { appetite: number; accepted: ReturnType<typeof acceptanceIndex>; today: string; links: Map<string, LinkBrief[]>; mapped: Set<string>; campaigns: Set<string>; documents: Set<string>; answered: Set<string> };

const L = (en: string, de: string): Label => ({ en, de });
const date = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const empty = (v: unknown) => v === null || v === undefined || String(v).trim() === '';

export function buildContext(): Ctx {
  const links = new Map<string, LinkBrief[]>();
  const push = (id: string, l: LinkBrief) => { if (!links.has(id)) links.set(id, []); links.get(id)!.push(l); };
  for (const l of all<any>(
    `SELECT l.a_id, l.b_id, l.relation, a.module AS am, a.status AS ast, b.module AS bm, b.status AS bst FROM links l
     JOIN records a ON a.id = l.a_id JOIN records b ON b.id = l.b_id WHERE a.deleted_at IS NULL AND b.deleted_at IS NULL`)) {
    push(l.a_id, { relation: l.relation, module: l.bm, status: l.bst });
    push(l.b_id, { relation: l.relation, module: l.am, status: l.ast });
  }
  const ids = (sql: string) => new Set(all<{ id: string }>(sql).map((r) => r.id));
  return {
    appetite: getSettings().risk.appetite, accepted: acceptanceIndex(),
    today: new Date().toISOString().slice(0, 10), links,
    mapped: ids('SELECT DISTINCT control_id AS id FROM requirement_controls'),
    campaigns: ids('SELECT DISTINCT policy_id AS id FROM ack_campaigns'),
    documents: ids('SELECT record_id AS id FROM attachments UNION SELECT record_id AS id FROM external_refs'),
    answered: ids("SELECT DISTINCT record_id AS id FROM form_requests WHERE status = 'submitted' AND record_id IS NOT NULL"),
  };
}

const RULES: Record<string, (r: Row, c: Ctx, has: (module: string, relation?: string) => boolean, add: (code: string, severity: Severity, en: string, de: string) => void) => void> = {
  assets(r, _c, has, add) {
    const d = r.data;
    if (r.status === 'retired') return;
    if (empty(d.classification)) add('asset.classification', 'low', 'No classification is set.', 'Es ist keine Klassifizierung gesetzt.');
    if ([d.confidentiality, d.integrity, d.availability].every(empty)) add('asset.protection', 'low', 'The protection needs are not rated.', 'Der Schutzbedarf ist nicht bewertet.');
    if ([d.confidentiality, d.integrity, d.availability].some((v) => Number(v) >= 4) && !has('risks')) add('asset.no_risk', 'medium', 'High protection need, but no risk is linked.', 'Hoher Schutzbedarf, aber kein Risiko verknüpft.');
  },
  risks(r, _c, has, add) {
    const d = r.data;
    if (r.status === 'closed') return;
    if (empty(d.treatment) && r.status !== 'identified') add('risk.no_treatment', 'medium', 'No treatment has been decided.', 'Es ist keine Behandlung festgelegt.');
    if (d.treatment === 'mitigate' && !has('controls')) add('risk.no_control', 'high', 'The risk is to be reduced, but no control is linked.', 'Das Risiko soll reduziert werden, aber es ist keine Massnahme verknüpft.');
    if (d.treatment === 'mitigate' && empty(d.treatment_plan)) add('risk.no_plan', 'low', 'There is no treatment plan.', 'Es gibt keinen Massnahmenplan.');
    if (Number(d.score) >= 15 && empty(d.residual_score)) add('risk.no_residual', 'medium', 'High risk without a residual rating.', 'Hohes Risiko ohne Bewertung des Restrisikos.');
    if (!empty(d.residual_score) && Number(d.residual_score) > Number(d.score)) add('risk.residual_higher', 'low', 'The residual risk is rated higher than the inherent risk.', 'Das Restrisiko ist höher bewertet als das Bruttorisiko.');
    if (d.treatment === 'accept' && Number(d.residual_score ?? d.score) >= 15) add('risk.high_accepted', 'medium', 'A high risk is accepted. Check that management has signed this off.', 'Ein hohes Risiko wird akzeptiert. Prüfen Sie, ob die Geschäftsleitung dies freigegeben hat.');
    if (!has('assets')) add('risk.no_asset', 'low', 'No asset is linked.', 'Es ist kein Asset verknüpft.');
  },
  controls(r, c, has, add) {
    const d = r.data;
    const excluded = r.status === 'not_applicable' || d.applicable === false;
    if (excluded) {
      if (empty(d.justification)) add('control.exclusion', 'medium', 'Excluded from the statement of applicability without a justification.', 'Ohne Begründung von der Erklärung zur Anwendbarkeit ausgenommen.');
      return;
    }
    if (r.status === 'implemented') {
      if (d.assurance === 'failed') add('control.test_failed', 'high', 'The last test failed.', 'Die letzte Prüfung wurde nicht bestanden.');
      else if (d.assurance === 'stale') add('control.evidence_stale', 'medium', 'The evidence has expired.', 'Der Nachweis ist abgelaufen.');
      else if (d.assurance !== 'proven') add('control.no_evidence', 'medium', 'Implemented, but there is no evidence.', 'Umgesetzt, aber ohne Nachweis.');
      if (empty(d.implementation)) add('control.no_description', 'low', 'It is not described how the control is implemented.', 'Es ist nicht beschrieben, wie die Massnahme umgesetzt ist.');
      if (empty(d.test_frequency)) add('control.no_test_plan', 'low', 'No test interval is set.', 'Es ist kein Prüfintervall festgelegt.');
    }
    if (!empty(d.next_test) && d.next_test < c.today) add('control.test_overdue', 'medium', `The test has been due since ${d.next_test}.`, `Die Prüfung ist seit dem ${date(d.next_test)} fällig.`);
    if (r.status === 'not_started' && (c.links.get(r.id) ?? []).some((l) => l.module === 'risks' && l.relation === 'mitigates' && l.status !== 'closed')) {
      add('control.risk_waiting', 'high', 'An open risk relies on this control, but it has not been started.', 'Ein offenes Risiko stützt sich auf diese Massnahme, sie ist aber nicht begonnen.');
    }
    if (!c.mapped.has(r.id)) add('control.unmapped', 'low', 'Not mapped to a requirement of any framework.', 'Keiner Anforderung eines Rahmenwerks zugeordnet.');
    void has;
  },
  evidence(r, c, has, add) {
    if (!has('controls', 'evidence_for')) add('evidence.unlinked', 'medium', 'Not linked to a control as evidence.', 'Nicht als Nachweis mit einer Massnahme verknüpft.');
    if (r.status === 'valid' && !c.documents.has(r.id) && empty(r.data.description)) add('evidence.empty', 'medium', 'Neither a description nor a document is attached.', 'Weder Beschreibung noch Dokument vorhanden.');
  },
  policies(r, c, _has, add) {
    const d = r.data;
    if (r.status === 'retired') return;
    if (empty(d.version)) add('policy.no_version', 'low', 'No version number is set.', 'Es ist keine Versionsnummer gesetzt.');
    if (r.status !== 'approved') return;
    if (empty(d.content) && !c.documents.has(r.id)) add('policy.no_content', 'medium', 'Approved, but there is neither a text nor a document.', 'Freigegeben, aber weder Text noch Dokument vorhanden.');
    if (empty(d.review_date)) add('policy.no_review', 'low', 'No date is set for the next review.', 'Es ist kein Datum für die nächste Überprüfung gesetzt.');
    if (!c.campaigns.has(r.id)) add('policy.no_acknowledgement', 'low', 'Never sent for acknowledgement.', 'Wurde noch nie zur Kenntnisnahme versendet.');
  },
  incidents(r, c, _has, add) {
    const d = r.data;
    const done = ['resolved', 'closed'].includes(r.status);
    const serious = ['high', 'critical'].includes(d.severity);
    if (!done && serious && !r.owner_id) add('incident.no_owner', 'high', 'A serious incident has nobody responsible.', 'Ein schwerer Vorfall hat keine verantwortliche Person.');
    if (done && empty(d.root_cause)) add('incident.no_cause', serious ? 'medium' : 'low', 'Resolved without a root cause.', 'Behoben, ohne dass eine Ursache festgehalten ist.');
    if (done && serious && empty(d.lessons_learned)) add('incident.no_lessons', 'low', 'No lessons learned are recorded.', 'Es sind keine Erkenntnisse festgehalten.');
    if (d.personal_data === true && d.authority_notified !== true) add('incident.notification', 'medium', 'Personal data is involved. Check whether the authority must be notified.', 'Personendaten sind betroffen. Prüfen Sie, ob eine Meldung an die Behörde nötig ist.');
    const days = Math.floor((Date.parse(c.today) - Date.parse(r.created_at)) / 86_400_000);
    if (!done && days > 30) add('incident.long_open', 'low', `Open for ${days} days.`, `Seit ${days} Tagen offen.`);
  },
  suppliers(r, c, _has, add) {
    const d = r.data;
    if (r.status === 'offboarded') return;
    const critical = ['high', 'critical'].includes(d.criticality);
    if (empty(d.criticality)) add('supplier.no_criticality', 'low', 'The criticality is not rated.', 'Die Kritikalität ist nicht bewertet.');
    if (empty(d.last_assessment) && !c.answered.has(r.id)) add('supplier.never_assessed', critical ? 'high' : 'low', critical ? 'A critical supplier that has never been assessed.' : 'Has never been assessed.', critical ? 'Ein kritischer Lieferant, der noch nie beurteilt wurde.' : 'Wurde noch nie beurteilt.');
    else if (!empty(d.last_assessment) && Date.parse(c.today) - Date.parse(d.last_assessment) > (critical ? 365 : 730) * 86_400_000) {
      add('supplier.assessment_old', 'medium', `The last assessment dates from ${d.last_assessment}.`, `Die letzte Beurteilung stammt vom ${date(d.last_assessment)}.`);
    }
    if (!empty(d.contract_end) && d.contract_end < c.today) add('supplier.contract_ended', 'medium', `The contract ended on ${d.contract_end}.`, `Der Vertrag ist am ${date(d.contract_end)} abgelaufen.`);
    if (empty(d.contact_email)) add('supplier.no_contact', 'low', 'No contact email, so no questionnaire can be sent.', 'Keine Kontakt-E-Mail, daher kann kein Fragebogen versendet werden.');
  },
  audits(r, _c, _has, add) {
    if (r.status === 'completed' && empty(r.data.summary)) add('audit.no_summary', 'low', 'Completed without a summary.', 'Abgeschlossen ohne Zusammenfassung.');
  },
  findings(r, _c, _has, add) {
    const d = r.data;
    if (['verified', 'closed'].includes(r.status)) return;
    if (empty(d.corrective_action)) add('finding.no_action', 'medium', 'No corrective action is defined.', 'Es ist keine Korrekturmassnahme festgelegt.');
    if (['major', 'minor'].includes(d.type) && empty(d.root_cause)) add('finding.no_cause', 'low', 'The root cause of the nonconformity is not recorded.', 'Die Ursache der Abweichung ist nicht festgehalten.');
    if (empty(d.due_date)) add('finding.no_due', 'low', 'No due date is set.', 'Es ist keine Fälligkeit gesetzt.');
  },
  tasks(r, _c, _has, add) {
    if (!['done', 'cancelled'].includes(r.status) && empty(r.data.due_date)) add('task.no_due', 'low', 'No due date is set.', 'Es ist keine Fälligkeit gesetzt.');
  },
};

export function checkRow(r: Row, c: Ctx): Finding[] {
  const mod = moduleMap.get(r.module);
  if (!mod) return [];
  const out: Finding[] = [];
  const add = (code: string, severity: Severity, en: string, de: string) => { out.push({ code, severity, message: L(en, de) }); };
  const has = (module: string, relation?: string) => (c.links.get(r.id) ?? []).some((l) => l.module === module && (!relation || l.relation === relation));
  const open = !mod.closedStatuses.includes(r.status) || r.module === 'controls';
  const excluded = r.module === 'controls' && (r.status === 'not_applicable' || r.data.applicable === false);
  if (open && !excluded && !r.owner_id && r.module !== 'evidence' && r.module !== 'incidents') add('owner', 'low', 'Nobody is responsible for this record.', 'Für diesen Eintrag ist niemand verantwortlich.');
  if (open && !excluded) {
    for (const key of ['review_date', 'due_date']) {
      const v = r.data[key];
      if (typeof v === 'string' && v && v < c.today && mod.fields.some((f) => f.key === key)) {
        add(key === 'review_date' ? 'review_overdue' : 'overdue', 'medium',
          key === 'review_date' ? `The review has been due since ${v}.` : `Overdue since ${v}.`, key === 'review_date' ? `Die Überprüfung ist seit dem ${date(v)} fällig.` : `Seit dem ${date(v)} überfällig.`);
      }
    }
    for (const f of mod.fields) if (f.required && !f.computed && empty(r.data[f.key])) add(`required.${f.key}`, 'low', `"${f.label.en}" is empty.`, `"${f.label.de}" ist leer.`);
  }
  RULES[r.module]?.(r, c, has, add);
  if (r.module === 'risks' && r.status !== 'closed') {
    const score = effectiveScore(r.data);
    const acc = c.accepted.get(r.id);
    const current = acc?.current(score) ?? false;
    if (c.appetite > 0 && score !== null && score > c.appetite && !current) {
      add('risk.above_appetite', 'high', `The score of ${score} is above the risk appetite of ${c.appetite}, and nobody has accepted the risk.`, `Der Risikowert von ${score} liegt über dem Risikoappetit von ${c.appetite}, und niemand hat das Risiko akzeptiert.`);
    } else if (r.status === 'accepted' && !current) {
      add('risk.acceptance_missing', 'medium', acc?.lapsed ? 'The acceptance has run out or no longer covers the score.' : 'Marked as accepted, but there is no formal acceptance.', acc?.lapsed ? 'Die Akzeptanz ist abgelaufen oder deckt den Risikowert nicht mehr.' : 'Als akzeptiert markiert, aber ohne formelle Akzeptanz.');
    }
  }
  if (r.module === 'incidents') {
    for (const d of deadlinesOf(r)) {
      if (d.state === 'overdue') add(`incident.deadline.${d.rule}`, 'high', `Reporting deadline passed without a report: ${d.name}.`, `Meldefrist ohne Meldung abgelaufen: ${d.name}.`);
      else if (d.state === 'open') add(`incident.deadline.${d.rule}`, 'medium', `A reporting deadline runs (${Math.max(0, Math.round(d.hoursLeft))} h left): ${d.name}.`, `Eine Meldefrist läuft (noch ${Math.max(0, Math.round(d.hoursLeft))} Std.): ${d.name}.`);
    }
  }
  const rank = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

const rowOf = (r: any): Row => ({ ...r, data: parse(r.data, {}) });

export function checkRecord(recordId: string): Finding[] {
  const r = all<any>('SELECT id, module, ref, title, status, owner_id, data, created_at, updated_at FROM records WHERE id = ? AND deleted_at IS NULL', recordId)[0];
  return r ? checkRow(rowOf(r), buildContext()) : [];
}

/** All findings over the registers a user may read, the most serious first. */
export function checkAll(readable: (m: ModuleDef) => boolean, viewer?: Viewer) {
  const vis = viewer ? visibleSql(viewer, '') : { sql: '1 = 1', params: [] };
  const ctx = buildContext();
  const counts = { high: 0, medium: 0, low: 0 };
  const byModule: { module: string; records: number; findings: number; high: number }[] = [];
  const items: { record: { id: string; module: string; ref: string; title: string; status: string }; findings: Finding[] }[] = [];
  for (const m of modules.filter(readable)) {
    let n = 0, high = 0, records = 0;
    for (const raw of all<any>('SELECT id, module, ref, title, status, owner_id, data, created_at, updated_at FROM records WHERE module = ? AND deleted_at IS NULL AND ' + vis.sql + ' ORDER BY ref', m.key, ...vis.params)) {
      const r = rowOf(raw);
      const findings = checkRow(r, ctx);
      if (!findings.length) continue;
      records++; n += findings.length;
      for (const f of findings) { counts[f.severity]++; if (f.severity === 'high') high++; }
      items.push({ record: { id: r.id, module: r.module, ref: r.ref, title: r.title, status: r.status }, findings });
    }
    if (n) byModule.push({ module: m.key, records, findings: n, high });
  }
  const rank = (i: (typeof items)[number]) => (i.findings[0].severity === 'high' ? 0 : i.findings[0].severity === 'medium' ? 1 : 2);
  items.sort((a, b) => rank(a) - rank(b) || a.record.ref.localeCompare(b.record.ref));
  return { counts, total: counts.high + counts.medium + counts.low, byModule, items };
}
