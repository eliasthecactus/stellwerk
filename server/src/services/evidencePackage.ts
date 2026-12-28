/**
 * The audit evidence package: one framework with its requirements, the controls mapped to them, the evidence for
 * those controls and every attached file, as one ZIP an auditor can open without an account. index.html is the way
 * in; the CSV files hold the same as tables; manifest.json lists every file with its SHA-256.
 */
import { today } from '../day.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { all, one } from '../db.js';
import { config } from '../config.js';
import { sha256 } from '../crypto.js';
import { can, type Actor, type AuthUser } from '../http.js';
import { audit } from './audit.js';
import { evidenceOf } from './assurance.js';
import { frameworkCsv, getFramework } from './frameworks.js';
import { canSee, getModule, getRecord, type Rec } from './records.js';
import { getSettings, productName } from './settings.js';
import { ZipWriter } from './zip.js';

type Lang = 'en' | 'de';
const TEXT: Record<string, [string, string]> = {
  title: ['Audit evidence package', 'Nachweispaket für das Audit'],
  generated: ['Generated', 'Erstellt'],
  by: ['by', 'von'],
  intro: [
    'This package shows the state at the time it was generated. Files are under "files"; manifest.json lists each with its SHA-256.',
    'Dieses Paket zeigt den Stand zum Zeitpunkt der Erstellung. Die Dateien liegen unter "files"; manifest.json führt jede mit ihrem SHA-256 auf.',
  ],
  requirements: ['Requirements', 'Anforderungen'],
  controls: ['Controls', 'Controls'],
  evidence: ['Evidence', 'Nachweise'],
  code: ['Code', 'Code'],
  requirement: ['Requirement', 'Anforderung'],
  applicable: ['Applicable', 'Anwendbar'],
  maturity: ['Rating', 'Bewertung'],
  target: ['Target', 'Ziel'],
  coverage: ['Coverage', 'Abdeckung'],
  note: ['Note', 'Bemerkung'],
  yes: ['yes', 'ja'],
  no: ['no', 'nein'],
  status: ['Status', 'Status'],
  assurance: ['Assurance', 'Nachweisstand'],
  owner: ['Owner', 'Verantwortlich'],
  lastTested: ['Last tested', 'Zuletzt geprüft'],
  procedure: ['How it is tested', 'Wie geprüft wird'],
  requirementsOf: ['Requirements', 'Anforderungen'],
  files: ['Files', 'Dateien'],
  result: ['Result', 'Ergebnis'],
  method: ['Method', 'Methode'],
  collected: ['Collected on', 'Erhoben am'],
  validUntil: ['Valid until', 'Gültig bis'],
  noEvidence: ['No evidence recorded.', 'Kein Nachweis erfasst.'],
  noControls: ['No control mapped.', 'Kein Control zugeordnet.'],
  left: ['Not included', 'Nicht enthalten'],
  leftHint: [
    'These files did not fit into the package or are missing on the server.',
    'Diese Dateien hatten im Paket keinen Platz oder fehlen auf dem Server.',
  ],
  hidden: [
    'records are not shown because the person who made this package may not see them.',
    'Einträge sind nicht aufgeführt, weil die Person, die das Paket erstellt hat, sie nicht sehen darf.',
  ],
};
const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (rows: unknown[][]) => '\ufeff' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
/** A file name that is safe inside an archive on every system. */
export const safeName = (name: string) =>
  name
    .normalize('NFC')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/^\.+/, '_')
    .trim()
    .slice(0, 120) || 'file';

export function buildEvidencePackage(
  frameworkId: string,
  user: AuthUser,
  lang: Lang,
  actor: Actor,
): { file: string; name: string } {
  const t = (k: string) => TEXT[k][lang === 'de' ? 1 : 0];
  const f = getFramework(frameworkId);
  const label = (module: string, field: string, value: unknown) => {
    const mod = getModule(module);
    const opts = field === 'status' ? mod.statuses : mod.fields.find((x) => x.key === field)?.options;
    return (
      opts?.find((o) => o.value === value)?.label[lang] ?? (value === null || value === undefined ? '' : String(value))
    );
  };
  const users = new Map(all<{ id: string; name: string }>('SELECT id, name FROM users').map((u) => [u.id, u.name]));

  // Only what this person may read goes in. What is left out is counted, so the package does not look complete when it is not.
  const hiddenIds = new Set<string>();
  const visible = (id: string): Rec | null => {
    let rec: Rec;
    try {
      rec = getRecord(id);
    } catch {
      return null;
    }
    if (!can(user, `${rec.module}.read`) || !canSee(user, rec)) {
      hiddenIds.add(rec.id);
      return null;
    }
    return rec;
  };
  const controls = new Map<string, { rec: Rec; requirements: string[]; evidence: Rec[] }>();
  for (const r of f.requirements) {
    for (const c of r.controls) {
      if (!controls.has(c.id)) {
        const rec = visible(c.id);
        if (!rec) continue;
        controls.set(c.id, {
          rec,
          requirements: [],
          evidence: evidenceOf(c.id)
            .map((e) => visible(e.id))
            .filter((e): e is Rec => !!e),
        });
      }
      controls.get(c.id)!.requirements.push(r.code);
    }
  }
  const hidden = hiddenIds.size;
  const list = [...controls.values()].sort((a, b) => a.rec.ref.localeCompare(b.rec.ref));
  const evidence = new Map<string, { rec: Rec; controls: string[] }>();
  for (const c of list)
    for (const e of c.evidence) {
      if (!evidence.has(e.id)) evidence.set(e.id, { rec: e, controls: [] });
      evidence.get(e.id)!.controls.push(c.rec.ref);
    }

  const name = `${safeName(f.key || f.name)}-evidence-${today()}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stellwerk-package-'));
  const file = path.join(dir, `${name}.zip`);
  const zip = new ZipWriter(file);
  const manifest: { path: string; sha256: string; size: number }[] = [];
  const put = (p: string, data: Buffer | string) => {
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
    zip.add(p, buf);
    manifest.push({ path: p, sha256: sha256(buf), size: buf.length });
  };

  // Attachments of the controls and of their evidence.
  const filesOf = new Map<string, { path: string; filename: string }[]>();
  const left: string[] = [];
  for (const rec of [...list.map((c) => c.rec), ...[...evidence.values()].map((e) => e.rec)]) {
    const taken = new Set<string>();
    for (const a of all<{ id: string; filename: string; size: number }>(
      'SELECT id, filename, size FROM attachments WHERE record_id = ? ORDER BY created_at',
      rec.id,
    )) {
      const source = path.join(config.filesDir, a.id);
      if (zip.full(a.size) || !fs.existsSync(source)) {
        left.push(`${rec.ref}: ${a.filename}`);
        continue;
      }
      let n = safeName(a.filename);
      for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${i}-${safeName(a.filename)}`;
      taken.add(n.toLowerCase());
      const p = `files/${rec.ref}/${n}`;
      put(p, fs.readFileSync(source));
      filesOf.set(rec.id, [...(filesOf.get(rec.id) ?? []), { path: p, filename: a.filename }]);
    }
  }
  const links = (id: string) =>
    (filesOf.get(id) ?? []).map((x) => `<a href="${esc(encodeURI(x.path))}">${esc(x.filename)}</a>`).join('<br>');

  put('requirements.csv', frameworkCsv(f.id, lang));
  put(
    'controls.csv',
    csv([
      ['ref', 'title', 'status', 'assurance', 'owner', 'last_tested', 'next_test', 'requirements', 'evidence', 'files'],
      ...list.map((c) => [
        c.rec.ref,
        c.rec.title,
        label('controls', 'status', c.rec.status),
        label('controls', 'assurance', c.rec.data.assurance),
        users.get(c.rec.owner_id ?? '') ?? '',
        c.rec.data.last_tested,
        c.rec.data.next_test,
        c.requirements.join(' '),
        c.evidence.map((e) => e.ref).join(' '),
        (filesOf.get(c.rec.id) ?? []).map((x) => x.path).join(' '),
      ]),
    ]),
  );
  put(
    'evidence.csv',
    csv([
      ['ref', 'title', 'status', 'result', 'method', 'collected_on', 'valid_until', 'controls', 'description', 'files'],
      ...[...evidence.values()]
        .sort((a, b) => a.rec.ref.localeCompare(b.rec.ref))
        .map(({ rec: e, controls: cs }) => [
          e.ref,
          e.title,
          label('evidence', 'status', e.status),
          label('evidence', 'result', e.data.result),
          label('evidence', 'method', e.data.method),
          e.data.collected_on,
          e.data.valid_until,
          cs.join(' '),
          e.data.description,
          (filesOf.get(e.id) ?? []).map((x) => x.path).join(' '),
        ]),
    ]),
  );

  const generatedAt = new Date().toISOString();
  const org = getSettings().general.orgName;
  const reqRows = f.requirements
    .map(
      (
        r,
      ) => `<tr><td>${esc(r.code)}</td><td>${esc(r.title[lang] || r.title.en)}</td><td>${r.applicable ? t('yes') : t('no')}</td><td>${esc(r.maturity ?? '')}</td><td>${esc(r.target ?? '')}</td><td>${esc(r.coverage)}</td>
    <td>${
      r.controls
        .filter((c) => controls.has(c.id))
        .map((c) => `<a href="#${esc(c.ref)}">${esc(c.ref)}</a>`)
        .join(' ') || (r.applicable ? `<span class="muted">${t('noControls')}</span>` : '')
    }</td><td>${esc(r.note)}</td></tr>`,
    )
    .join('\n');
  const controlBlocks = list
    .map(
      (c) => `<section id="${esc(c.rec.ref)}"><h3>${esc(c.rec.ref)} ${esc(c.rec.title)}</h3>
    <dl><dt>${t('status')}</dt><dd>${esc(label('controls', 'status', c.rec.status))}</dd><dt>${t('assurance')}</dt><dd>${esc(label('controls', 'assurance', c.rec.data.assurance))}</dd>
    <dt>${t('owner')}</dt><dd>${esc(users.get(c.rec.owner_id ?? '') ?? '')}</dd><dt>${t('lastTested')}</dt><dd>${esc(c.rec.data.last_tested ?? '')}</dd>
    <dt>${t('requirementsOf')}</dt><dd>${esc(c.requirements.join(', '))}</dd>${c.rec.data.test_procedure ? `<dt>${t('procedure')}</dt><dd class="pre">${esc(c.rec.data.test_procedure)}</dd>` : ''}
    ${filesOf.has(c.rec.id) ? `<dt>${t('files')}</dt><dd>${links(c.rec.id)}</dd>` : ''}</dl>
    ${
      c.evidence.length
        ? `<table><thead><tr><th>${t('evidence')}</th><th>${t('result')}</th><th>${t('method')}</th><th>${t('collected')}</th><th>${t('validUntil')}</th><th>${t('status')}</th><th>${t('files')}</th></tr></thead><tbody>
    ${c.evidence
      .map(
        (
          e,
        ) => `<tr><td><strong>${esc(e.ref)}</strong> ${esc(e.title)}${e.data.description ? `<div class="pre muted">${esc(e.data.description)}</div>` : ''}</td><td>${esc(label('evidence', 'result', e.data.result))}</td><td>${esc(label('evidence', 'method', e.data.method))}</td>
      <td>${esc(e.data.collected_on ?? '')}</td><td>${esc(e.data.valid_until ?? '')}</td><td>${esc(label('evidence', 'status', e.status))}</td><td>${links(e.id)}</td></tr>`,
      )
      .join('\n')}</tbody></table>`
        : `<p class="muted">${t('noEvidence')}</p>`
    }</section>`,
    )
    .join('\n');
  put(
    'index.html',
    `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(f.name)}: ${t('title')}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;color:#18181b;max-width:1100px;margin:2rem auto;padding:0 1rem}h1{font-size:1.5rem;margin-bottom:.2rem}h2{margin-top:2.5rem;border-bottom:1px solid #d4d4d8;padding-bottom:.3rem}h3{margin:2rem 0 .5rem}
table{border-collapse:collapse;width:100%;margin:.5rem 0}th,td{border:1px solid #d4d4d8;padding:.35rem .5rem;text-align:left;vertical-align:top}th{background:#f4f4f5;font-weight:600}
dl{display:grid;grid-template-columns:12rem 1fr;gap:.2rem 1rem;margin:.5rem 0}dt{color:#52525b}dd{margin:0}.muted{color:#71717a}.pre{white-space:pre-wrap}a{color:#1d4ed8}@media print{a{color:inherit}section{break-inside:avoid}}</style></head><body>
<h1>${esc(f.name)}${f.version ? ` ${esc(f.version)}` : ''}</h1><p class="muted">${t('title')}${org ? ` · ${esc(org)}` : ''} · ${t('generated')} ${esc(generatedAt.slice(0, 16).replace('T', ' '))} UTC ${t('by')} ${esc(user.name)} · ${esc(productName())} ${esc(config.version)}</p>
<p>${t('intro')}</p>${hidden ? `<p><strong>${hidden}</strong> ${t('hidden')}</p>` : ''}
<h2>${t('requirements')}</h2><table><thead><tr><th>${t('code')}</th><th>${t('requirement')}</th><th>${t('applicable')}</th><th>${t('maturity')}</th><th>${t('target')}</th><th>${t('coverage')}</th><th>${t('controls')}</th><th>${t('note')}</th></tr></thead><tbody>
${reqRows}</tbody></table>
<h2>${t('controls')}</h2>${controlBlocks || `<p class="muted">${t('noControls')}</p>`}
${left.length ? `<h2>${t('left')}</h2><p>${t('leftHint')}</p><ul>${left.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</body></html>`,
  );

  const head = one<{ seq: number; hash: string }>('SELECT seq, hash FROM audit_log ORDER BY seq DESC LIMIT 1');
  zip.add(
    'manifest.json',
    JSON.stringify(
      {
        product: productName(),
        version: config.version,
        organisation: org,
        framework: { key: f.key, name: f.name, version: f.version },
        generatedAt,
        generatedBy: user.name,
        language: lang,
        counts: {
          requirements: f.requirements.length,
          controls: list.length,
          evidence: evidence.size,
          files: manifest.filter((m) => m.path.startsWith('files/')).length,
          notIncluded: left.length,
          hiddenRecords: hidden,
        },
        // The audit log entry the package was taken after: proof of the state it shows.
        auditLog: head ?? null,
        files: manifest,
      },
      null,
      2,
    ),
  );
  zip.end();
  audit({
    actor,
    action: 'framework.package_exported',
    entityType: 'framework',
    entityId: f.id,
    summary: `${f.name}: ${list.length} controls, ${evidence.size} evidence, ${manifest.length - 4} files`,
  });
  return { file, name: `${name}.zip` };
}
