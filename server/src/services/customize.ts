/**
 * Registers and fields that an administrator adds in the interface. They are stored in the database and merged into
 * the module registry, so the API, validation, lists, forms, workflows and MCP tools treat them like built-in ones.
 */
import { all, one, parse, run, tx } from '../db.js';
import { now } from '../crypto.js';
import { HttpError, badRequest, notFound, type Actor } from '../http.js';
import {
  AREAS,
  applyCustom,
  areaOf,
  builtinKeys,
  moduleMap,
  modules,
  type Field,
  type FieldType,
  type Label,
  type ModuleDef,
  type Option,
} from '../modules.js';
import { audit } from './audit.js';

export const CUSTOM_FIELD_TYPES: FieldType[] = [
  'text',
  'textarea',
  'markdown',
  'select',
  'number',
  'date',
  'datetime',
  'boolean',
  'email',
  'url',
  'rating',
];
export const COLORS = ['gray', 'slate', 'blue', 'green', 'amber', 'orange', 'red'];
export const ICONS = [
  'box',
  'flame',
  'shield-check',
  'badge-check',
  'file-text',
  'siren',
  'truck',
  'clipboard-check',
  'search-x',
  'check-square',
  'folder',
  'database',
  'server',
  'laptop',
  'key-round',
  'lock',
  'users',
  'building-2',
  'graduation-cap',
  'scale',
  'gavel',
  'book-open',
  'landmark',
  'life-buoy',
  'map-pin',
  'wrench',
  'bug',
  'cloud',
  'network',
  'calendar',
];
// Names that would collide with permissions or routes that are not registers.
const RESERVED = new Set([
  'forms',
  'workflows',
  'frameworks',
  'kpis',
  'acknowledgements',
  'audit',
  'admin',
  'records',
  'api',
  'meta',
  'links',
  'search',
  'reports',
  'docs',
  'access',
  'campaigns',
  'access_reviews',
  'ai',
]);

export const slug = (s: string, max = 40) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss')
    // Every run of other characters becomes one underscore, so no two of them stand next to each other: at an end
    // there is one to take off, never several.
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, max)
    .replace(/_$/, '');

function label(v: unknown, what: string, optional = false): Label | undefined {
  const en =
    typeof v === 'string' ? v : typeof (v as { en?: unknown } | null)?.en === 'string' ? (v as { en: string }).en : '';
  const de =
    typeof v === 'string' ? v : typeof (v as { de?: unknown } | null)?.de === 'string' ? (v as { de: string }).de : '';
  const a = en.trim().slice(0, 200),
    b = de.trim().slice(0, 200);
  if (!a && !b) {
    if (optional) return undefined;
    throw badRequest(`${what} is required`);
  }
  return { en: a || b, de: b || a };
}

function options(input: unknown, what: string, existing: Option[] = []): Option[] {
  if (!Array.isArray(input) || !input.length) throw badRequest(`${what} needs at least one option`);
  if (input.length > 60) throw badRequest(`${what} has too many options`);
  const out: Option[] = [];
  for (const raw of input) {
    const l = label(raw?.label ?? raw, `${what}: option label`)!;
    const given = typeof raw?.value === 'string' ? raw.value : '';
    // The value of an option that is already in use never changes, or records would point at nothing.
    const value = existing.some((o) => o.value === given) ? given : slug(given || l.en) || `option_${out.length + 1}`;
    if (out.some((o) => o.value === value)) throw badRequest(`${what}: the option "${l.en}" appears twice`);
    out.push({ value, label: l, ...(COLORS.includes(raw?.color) ? { color: raw.color } : {}) });
  }
  return out;
}

function cleanFields(moduleKey: string, input: unknown, existing: Field[], taken: Set<string>): Field[] {
  if (!Array.isArray(input)) throw badRequest('fields must be a list');
  if (input.length > 80) throw badRequest('A register can have at most 80 additional fields');
  const prefix = builtinKeys.has(moduleKey) ? 'x_' : '';
  const out: Field[] = [];
  for (const raw of input) {
    const l = label(raw?.label, 'Field label')!;
    const before = existing.find((f) => f.key === raw?.key);
    let key = before?.key ?? '';
    if (!key) {
      const base = (
        prefix + (slug(typeof raw?.key === 'string' && raw.key ? raw.key.replace(/^x_/, '') : l.en, 36) || 'field')
      ).replace(/^(\d)/, 'f_$1');
      key = base;
      for (let n = 2; taken.has(key) || out.some((f) => f.key === key); n++) key = `${base}_${n}`;
    }
    if (out.some((f) => f.key === key)) throw badRequest(`The field "${l.en}" appears twice`);
    const type = raw?.type as FieldType;
    if (!CUSTOM_FIELD_TYPES.includes(type))
      throw badRequest(`${l.en}: type must be one of ${CUSTOM_FIELD_TYPES.join(', ')}`);
    if (before && before.type !== type)
      throw badRequest(`${l.en}: the type of a field cannot be changed. Remove the field and add a new one.`);
    const f: Field = { key, label: l, type, custom: true };
    if (type === 'select') f.options = options(raw?.options, l.en, before?.options);
    if (raw?.required === true) f.required = true;
    if (raw?.list === true) f.list = true;
    const help = label(raw?.help, 'help', true);
    if (help) f.help = help;
    const section = label(raw?.section, 'section', true);
    if (section) f.section = section;
    out.push(f);
  }
  return out;
}

/** Reads the stored customisation and rebuilds the registry. Called at start and after every change. */
export function loadCustom(): void {
  const fields: Record<string, Field[]> = {};
  for (const r of all<{ module: string; definition: string }>(
    'SELECT module, definition FROM custom_fields ORDER BY module, position',
  )) {
    const f = parse<Field | null>(r.definition, null);
    if (f) (fields[r.module] ??= []).push(f);
  }
  const registers = all<{ definition: string }>('SELECT definition FROM custom_registers ORDER BY position, created_at')
    .map((r) => parse<ModuleDef | null>(r.definition, null))
    .filter((r): r is ModuleDef => !!r)
    .map((r) => ({ ...r, fields: fields[r.key] ?? [] }));
  applyCustom(registers, Object.fromEntries(Object.entries(fields).filter(([k]) => builtinKeys.has(k))));
}

function storeFields(moduleKey: string, fields: Field[]): void {
  run('DELETE FROM custom_fields WHERE module = ?', moduleKey);
  fields.forEach((f, i) =>
    run(
      'INSERT INTO custom_fields (module, key, definition, position) VALUES (?,?,?,?)',
      moduleKey,
      f.key,
      JSON.stringify(f),
      i,
    ),
  );
}

export function customView() {
  const counts = Object.fromEntries(
    all<{ module: string; n: number }>(
      'SELECT module, COUNT(*) AS n FROM records WHERE deleted_at IS NULL GROUP BY module',
    ).map((r) => [r.module, r.n]),
  );
  return {
    icons: ICONS,
    colors: COLORS,
    fieldTypes: CUSTOM_FIELD_TYPES,
    areas: AREAS.filter((a) => a.key !== 'reporting'),
    registers: modules.map((m) => ({
      key: m.key,
      prefix: m.prefix,
      label: m.label,
      labelPlural: m.labelPlural,
      description: m.description,
      icon: m.icon,
      area: m.area,
      custom: !!m.custom,
      statuses: m.statuses.map((s) => ({ ...s, closed: m.closedStatuses.includes(s.value) })),
      records: counts[m.key] ?? 0,
      builtinFields: m.fields.filter((f) => !f.custom).map((f) => ({ key: f.key, label: f.label, type: f.type })),
      fields: m.fields.filter((f) => f.custom),
    })),
  };
}

export type RegisterInput = {
  key?: unknown;
  prefix?: unknown;
  label?: unknown;
  labelPlural?: unknown;
  description?: unknown;
  icon?: unknown;
  area?: unknown;
  /** Before 0.35: 'register', 'assurance' or 'work'. Still read, and turned into an area. */
  group?: unknown;
  statuses?: unknown;
  fields?: unknown;
  roles?: { full?: unknown; read?: unknown } | null;
};

function cleanStatuses(input: unknown, existing: Option[] = []): { statuses: Option[]; closedStatuses: string[] } {
  const list =
    Array.isArray(input) && input.length
      ? input
      : [
          { label: { en: 'Open', de: 'Offen' }, color: 'blue' },
          { label: { en: 'Closed', de: 'Geschlossen' }, color: 'gray', closed: true },
        ];
  const statuses = options(list, 'Statuses', existing);
  const closedStatuses = statuses.filter((_s, i) => list[i]?.closed === true).map((s) => s.value);
  if (closedStatuses.length === statuses.length) throw badRequest('At least one status must count as open');
  return { statuses, closedStatuses };
}

function grant(roleIds: unknown, perms: string[]): void {
  if (!Array.isArray(roleIds)) return;
  for (const id of roleIds) {
    const role = one<{ id: string; permissions: string }>('SELECT id, permissions FROM roles WHERE id = ?', String(id));
    if (!role) throw badRequest('roles contains an unknown role');
    const current = parse<string[]>(role.permissions, []);
    if (current.includes('*')) continue;
    run('UPDATE roles SET permissions = ? WHERE id = ?', JSON.stringify([...new Set([...current, ...perms])]), role.id);
  }
}

export function createRegister(input: RegisterInput, actor: Actor): ModuleDef {
  const plural = label(input.labelPlural, 'Name (plural)')!;
  const singular = label(input.label, 'Name (singular)')!;
  const key = slug(typeof input.key === 'string' && input.key ? input.key : plural.en, 30);
  if (!/^[a-z][a-z0-9_]{1,29}$/.test(key))
    throw badRequest('The key must start with a letter and may contain lower-case letters, digits and underscores');
  if (moduleMap.has(key) || RESERVED.has(key))
    throw new HttpError(409, `A register with the key "${key}" already exists`);
  const prefix = String(input.prefix ?? '')
    .trim()
    .toUpperCase();
  if (!/^[A-Z]{2,5}$/.test(prefix)) throw badRequest('The prefix for references must be 2 to 5 letters');
  if (modules.some((m) => m.prefix === prefix))
    throw new HttpError(409, `The prefix ${prefix} is already used by another register`);
  const def: ModuleDef = {
    key,
    prefix,
    label: singular,
    labelPlural: plural,
    description: label(input.description, 'description', true) ?? { en: '', de: '' },
    icon: ICONS.includes(input.icon as string) ? (input.icon as string) : 'folder',
    area: areaOf(input.area, input.group),
    ...cleanStatuses(input.statuses),
    fields: [],
    custom: true,
  };
  const fields = cleanFields(key, input.fields ?? [], [], new Set());
  tx(() => {
    const position = one<{ p: number }>('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM custom_registers')?.p ?? 1;
    run(
      'INSERT INTO custom_registers (key, definition, position, created_at) VALUES (?,?,?,?)',
      key,
      JSON.stringify(def),
      position,
      now(),
    );
    storeFields(key, fields);
    grant(input.roles?.full, [`${key}.*`]);
    grant(input.roles?.read, [`${key}.read`]);
    audit({
      actor,
      action: 'register.created',
      entityType: 'register',
      entityId: key,
      summary: `${plural.en} (${prefix})`,
    });
  });
  loadCustom();
  return moduleMap.get(key)!;
}

export function updateRegister(key: string, input: RegisterInput, actor: Actor): ModuleDef {
  const mod = moduleMap.get(key);
  if (!mod) throw notFound(`Unknown register "${key}"`);
  tx(() => {
    if (mod.custom) {
      // The register is known from when the server started. What is stored for it may have been damaged since.
      const stored = parse<ModuleDef | null>(
        one<{ definition: string }>('SELECT definition FROM custom_registers WHERE key = ?', key)?.definition,
        null,
      );
      if (!stored || typeof stored !== 'object' || !Array.isArray(stored.statuses))
        throw new HttpError(
          409,
          `The stored definition of the register "${key}" cannot be read, so it cannot be changed.`,
        );
      const next: ModuleDef = { ...stored };
      if (input.label !== undefined) next.label = label(input.label, 'Name (singular)')!;
      if (input.labelPlural !== undefined) next.labelPlural = label(input.labelPlural, 'Name (plural)')!;
      if (input.description !== undefined)
        next.description = label(input.description, 'description', true) ?? { en: '', de: '' };
      if (input.icon !== undefined && ICONS.includes(input.icon as string)) next.icon = input.icon as string;
      if (input.area !== undefined || input.group !== undefined) next.area = areaOf(input.area, input.group);
      delete (next as { group?: string }).group;
      if (input.statuses !== undefined) {
        const s = cleanStatuses(input.statuses, stored.statuses);
        const gone = stored.statuses.filter((o) => !s.statuses.some((n) => n.value === o.value)).map((o) => o.value);
        for (const g of gone) {
          const n = one<{ n: number }>(
            'SELECT COUNT(*) AS n FROM records WHERE module = ? AND status = ? AND deleted_at IS NULL',
            key,
            g,
          )!.n;
          if (n)
            throw new HttpError(
              409,
              `The status "${g}" is still used by ${n} record(s). Move them to another status first.`,
            );
        }
        Object.assign(next, s);
      }
      run('UPDATE custom_registers SET definition = ? WHERE key = ?', JSON.stringify({ ...next, fields: [] }), key);
    } else if (
      ['label', 'labelPlural', 'description', 'icon', 'area', 'group', 'statuses'].some(
        (k) => (input as Record<string, unknown>)[k] !== undefined,
      )
    ) {
      throw badRequest('Only the additional fields of a built-in register can be changed');
    }
    if (input.fields !== undefined) {
      const existing = mod.fields.filter((f) => f.custom);
      storeFields(
        key,
        cleanFields(key, input.fields, existing, new Set(mod.fields.filter((f) => !f.custom).map((f) => f.key))),
      );
    }
    audit({ actor, action: 'register.updated', entityType: 'register', entityId: key, summary: mod.labelPlural.en });
  });
  loadCustom();
  return moduleMap.get(key)!;
}

export function deleteRegister(key: string, actor: Actor): void {
  const mod = moduleMap.get(key);
  if (!mod) throw notFound(`Unknown register "${key}"`);
  if (!mod.custom) throw badRequest('Built-in registers cannot be deleted');
  const n = one<{ n: number }>('SELECT COUNT(*) AS n FROM records WHERE module = ? AND deleted_at IS NULL', key)!.n;
  if (n) throw new HttpError(409, `This register still holds ${n} record(s). Delete them first.`);
  tx(() => {
    run('DELETE FROM records WHERE module = ?', key);
    run('DELETE FROM counters WHERE module = ?', key);
    run('DELETE FROM custom_fields WHERE module = ?', key);
    run('DELETE FROM custom_registers WHERE key = ?', key);
    for (const role of all<{ id: string; permissions: string }>('SELECT id, permissions FROM roles')) {
      const perms = parse<string[]>(role.permissions, []);
      const kept = perms.filter((p) => !p.startsWith(`${key}.`));
      if (kept.length !== perms.length)
        run('UPDATE roles SET permissions = ? WHERE id = ?', JSON.stringify(kept), role.id);
    }
    audit({ actor, action: 'register.deleted', entityType: 'register', entityId: key, summary: mod.labelPlural.en });
  });
  loadCustom();
}
