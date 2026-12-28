/**
 * Import of records from CSV text (a file, or cells pasted from a spreadsheet). The first line holds the column
 * names. A column is matched to a field by its key or its label in English or German. A row with a `ref` that
 * exists in the register updates that record, every other row creates one. A dry run reports what would happen.
 */
import { all } from '../db.js';
import { badRequest, can, forbidden, type Actor, type AuthUser } from '../http.js';
import { validateData, ValidationError, type Field, type ModuleDef } from '../modules.js';
import { audit } from './audit.js';
import { canSee, createRecord, findRecord, getModule, updateRecord, type RecordInput } from './records.js';

/** What a row is refused with: `details` lists the issues when the check of the fields found some. */
type Refusal = { message?: string; details: string[] };

export const MAX_IMPORT_ROWS = 2000;
/** Columns that are not fields of the register. */
const CORE = ['ref', 'title', 'status', 'owner'] as const;
const IGNORED = new Set(['created_at', 'updated_at', 'id']);

/**
 * The separator of a CSV: the one that occurs most in its heading row. What stands inside quotes does not count, neither
 * a comma in a heading ("Name, first name") nor a line break, with which spreadsheets write a heading of two lines.
 */
function separatorOf(src: string): string {
  const seen: Record<string, number> = { '\t': 0, ';': 0, ',': 0 };
  let quoted = false,
    // A quote only opens a cell at its beginning, as below.
    start = true,
    started = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      // A doubled quote is one inside the cell: it closes and opens again.
      if (c === '"') quoted = false;
      start = c === '"' && src[i + 1] === '"';
    } else if (c === '"' && start) quoted = started = true;
    else if (c === '\n' || c === '\r') {
      if (started) break;
    } else {
      start = c in seen;
      if (start) seen[c]++;
      started = true;
    }
  }
  if (seen['\t'] && seen['\t'] >= seen[';'] && seen['\t'] >= seen[',']) return '\t';
  return seen[';'] > seen[','] ? ';' : ',';
}

/** Reads CSV with quoted cells, separated by commas, semicolons or tabs. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const sep = separatorOf(src);
  const rows: string[][] = [];
  let row: string[] = [],
    cell = '',
    quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

const norm = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ');

/** The field or core column a header stands for, or '' when it is not known. */
function targetOf(mod: ModuleDef, header: string): string {
  const h = norm(header);
  if (!h) return '';
  const core: Record<string, string> = {
    ref: 'ref',
    reference: 'ref',
    referenz: 'ref',
    title: 'title',
    titel: 'title',
    name: 'title',
    status: 'status',
    owner: 'owner',
    verantwortlich: 'owner',
    'owner email': 'owner',
  };
  if (core[h]) return core[h];
  const f =
    mod.fields.find((x) => norm(x.key) === h) ??
    mod.fields.find((x) => norm(x.label.en) === h || norm(x.label.de) === h);
  return f && !f.computed ? f.key : '';
}

const TRUE = new Set(['true', 'yes', 'y', 'ja', 'j', '1', 'x', 'wahr']);
const FALSE = new Set(['false', 'no', 'n', 'nein', '0', 'falsch']);

function toDate(v: string): string | null {
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(v);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

/** Brings the text of a cell into the value the field expects. Returns the text itself when it cannot, so validation names the problem. */
function coerce(f: Field, raw: string): unknown {
  // The export puts an apostrophe in front of cells a spreadsheet would run as a formula. Take it off again.
  const v = raw.trim().replace(/^'(?=[=+\-@])/, '');
  if (v === '') return null;
  switch (f.type) {
    case 'number':
    case 'rating': {
      const n = Number(v.replace(/[’']/g, '').replace(',', '.'));
      return Number.isFinite(n) ? n : v;
    }
    case 'boolean':
      return TRUE.has(v.toLowerCase()) ? true : FALSE.has(v.toLowerCase()) ? false : v;
    case 'select': {
      const n = norm(v);
      return (
        f.options!.find((o) => o.value === v)?.value ??
        f.options!.find((o) => norm(o.value) === n || norm(o.label.en) === n || norm(o.label.de) === n)?.value ??
        v
      );
    }
    case 'date':
      return toDate(v) ?? v;
    case 'datetime': {
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return v;
      const m = /^(.+?)[ T](\d{1,2}):(\d{2})/.exec(v);
      const d = toDate(m ? m[1] : v);
      return d ? `${d}T${m ? m[2].padStart(2, '0') : '00'}:${m ? m[3] : '00'}` : v;
    }
    default:
      return v;
  }
}

export type ImportInput = { csv?: unknown; mapping?: unknown; dryRun?: unknown; skipErrors?: unknown };
export type ImportRow = {
  line: number;
  action: 'create' | 'update' | 'error' | 'unchanged';
  ref: string | null;
  title: string;
  errors: string[];
};
export type ImportResult = {
  dryRun: boolean;
  columns: { header: string; target: string }[];
  targets: { key: string; label: { en: string; de: string } }[];
  rows: ImportRow[];
  summary: { create: number; update: number; unchanged: number; error: number };
  applied: boolean;
};

export function importRecords(moduleKey: string, input: ImportInput, user: AuthUser, actor: Actor): ImportResult {
  const mod = getModule(moduleKey);
  if (typeof input.csv !== 'string' || !input.csv.trim())
    throw badRequest('csv is required: the text of the file, with the column names in the first line');
  const table = parseCsv(input.csv);
  if (table.length < 2) throw badRequest('The file needs a line with column names and at least one line with values');
  if (table.length - 1 > MAX_IMPORT_ROWS) throw badRequest(`At most ${MAX_IMPORT_ROWS} rows per import`);
  const headers = table[0].map((h) => h.trim());
  const given = (input.mapping && typeof input.mapping === 'object' ? input.mapping : {}) as Record<string, unknown>;
  const valid = new Set<string>([...CORE, ...mod.fields.filter((f) => !f.computed).map((f) => f.key)]);
  const columns = headers.map((header) => {
    const chosen = given[header];
    const target = typeof chosen === 'string' ? chosen : IGNORED.has(norm(header)) ? '' : targetOf(mod, header);
    if (target && !valid.has(target)) throw badRequest(`"${target}" is not a field of ${mod.labelPlural.en}`);
    return { header, target };
  });
  const used = columns.filter((c) => c.target).map((c) => c.target);
  const twice = used.find((t, i) => used.indexOf(t) !== i);
  if (twice) throw badRequest(`Two columns are mapped to "${twice}"`);

  const users = all<{ id: string; email: string; name: string }>('SELECT id, email, name FROM users WHERE active = 1');
  const mayCreate = can(user, `${mod.key}.create`),
    mayUpdate = can(user, `${mod.key}.update`);
  if (!mayCreate && !mayUpdate) throw forbidden();
  const dryRun = input.dryRun !== false;
  const fieldOf = new Map(mod.fields.map((f) => [f.key, f]));
  const seenRefs = new Set<string>();

  const plan = table.slice(1).map((cells, i) => {
    const errors: string[] = [];
    const rec: RecordInput & { data: Record<string, unknown> } = { data: {} };
    let ref = '';
    columns.forEach((c, n) => {
      const raw = (cells[n] ?? '').trim();
      if (!c.target) return;
      if (c.target === 'ref') {
        ref = raw.toUpperCase();
        return;
      }
      if (c.target === 'title') {
        if (raw) rec.title = raw;
        return;
      }
      if (c.target === 'status') {
        if (!raw) return;
        const n2 = norm(raw);
        const s = mod.statuses.find(
          (x) => x.value === raw || norm(x.value) === n2 || norm(x.label.en) === n2 || norm(x.label.de) === n2,
        );
        if (s) rec.status = s.value;
        else errors.push(`status: "${raw}" is not one of ${mod.statuses.map((x) => x.value).join(', ')}`);
        return;
      }
      if (c.target === 'owner') {
        if (!raw) return;
        const l = raw.toLowerCase();
        const hits = users.filter((u) => u.email.toLowerCase() === l || u.name.toLowerCase() === l);
        if (hits.length === 1) rec.owner_id = hits[0].id;
        else
          errors.push(
            hits.length
              ? `owner: "${raw}" fits several users, use the email address`
              : `owner: no active user "${raw}"`,
          );
        return;
      }
      const v = coerce(fieldOf.get(c.target)!, raw);
      // An empty cell leaves the field as it is: only cells with a value change a record.
      if (v !== null) rec.data[c.target] = v;
    });
    const existing = ref ? findRecord(ref) : null;
    const target = existing && existing.module === mod.key && canSee(user, existing) ? existing : null;
    if (ref && !target)
      errors.push(`ref: ${ref} does not exist in ${mod.labelPlural.en}. Leave the cell empty to create a record.`);
    if (ref && seenRefs.has(ref)) errors.push(`ref: ${ref} appears more than once`);
    if (ref) seenRefs.add(ref);
    if (target && !mayUpdate) errors.push('You may not change records of this register');
    if (!target && !ref && !mayCreate) errors.push('You may not create records in this register');
    if (!target && !rec.title) errors.push('title: is required');
    return { line: i + 2, rec, target, errors, title: String(rec.title ?? target?.title ?? '') };
  });

  // The same checks a single record gets, without writing: unknown select values, bad dates, missing required fields.
  const rows: ImportRow[] = plan.map((p) => {
    const errors = [...p.errors];
    if (!errors.length) {
      try {
        checkOnly(mod, p.rec, p.target?.data);
      } catch (e) {
        errors.push(
          ...(Array.isArray((e as Refusal)?.details) ? (e as Refusal).details : [String((e as Refusal)?.message ?? e)]),
        );
      }
    }
    return {
      line: p.line,
      action: errors.length ? 'error' : p.target ? 'update' : 'create',
      ref: p.target?.ref ?? null,
      title: p.title,
      errors,
    };
  });

  const failed = rows.filter((r) => r.action === 'error').length;
  let applied = false;
  if (!dryRun) {
    if (failed && input.skipErrors !== true)
      throw badRequest(
        `${failed} of ${rows.length} rows have errors. Correct them, or import with skipErrors to leave them out.`,
        rows.filter((r) => r.action === 'error').slice(0, 50),
      );
    plan.forEach((p, i) => {
      const row = rows[i];
      if (row.action === 'error') return;
      try {
        if (p.target) {
          const after = updateRecord(p.target.id, p.rec, actor, { bulk: true });
          if (after.updated_at === p.target.updated_at) row.action = 'unchanged';
        } else {
          row.ref = createRecord(mod.key, p.rec, actor, { bulk: true }).ref;
        }
      } catch (e) {
        row.action = 'error';
        row.errors.push(
          ...(Array.isArray((e as Refusal)?.details) ? (e as Refusal).details : [String((e as Refusal)?.message ?? e)]),
        );
      }
    });
    applied = true;
  }
  const summary = { create: 0, update: 0, unchanged: 0, error: 0 };
  for (const r of rows) summary[r.action]++;
  if (applied)
    audit({
      actor,
      action: 'records.imported',
      entityType: mod.key,
      summary: `${summary.create} created, ${summary.update} updated, ${summary.error} left out`,
      details: summary,
    });
  return {
    dryRun,
    applied,
    columns,
    rows,
    summary,
    targets: [
      { key: 'ref', label: { en: 'Reference (updates that record)', de: 'Referenz (aktualisiert diesen Eintrag)' } },
      { key: 'title', label: { en: 'Title', de: 'Titel' } },
      { key: 'status', label: { en: 'Status', de: 'Status' } },
      { key: 'owner', label: { en: 'Owner (email or name)', de: 'Verantwortlich (E-Mail oder Name)' } },
      ...mod.fields.filter((f) => !f.computed).map((f) => ({ key: f.key, label: f.label })),
    ],
  };
}

function checkOnly(mod: ModuleDef, rec: RecordInput, existing?: Record<string, unknown>): void {
  if (typeof rec.title === 'string' && rec.title.length > 300)
    throw badRequest('Validation failed', ['title: is too long']);
  try {
    validateData(mod, (rec.data ?? {}) as Record<string, unknown>, existing ? { ...existing } : undefined);
  } catch (e) {
    if (e instanceof ValidationError) throw badRequest('Validation failed', e.issues);
    throw e;
  }
}
