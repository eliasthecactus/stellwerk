/**
 * The template library: playbooks, plans and policies to start from, and sets of entries for other registers such as
 * the threat catalogue, in German and English. They come from the public repository stellwerk-templates. Each release brings the library of its day along, as the file `server/templates.json`.
 *
 * Nothing happens by itself. GitHub is asked only when an administrator presses the button, and a newer library is
 * shown before it is taken over. A record made from a template belongs to the people who work on it: when the template
 * gets a newer version, the record says so, and somebody decides field by field what of it they want.
 *
 * A library from outside is signed. What is not signed with a key this version knows (template-key.ts) is refused, no
 * matter how it got here.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { Type, type Static } from 'typebox';
import { all, one, parse, run, tx } from '../db.js';
import { now } from '../crypto.js';
import { HttpError, badRequest, can, forbidden, notFound, type Actor, type AuthUser } from '../http.js';
import { moduleMap, validateData, type Field, type ModuleDef } from '../modules.js';
import { IsoDate } from '../schemas.js';
import { problemWith } from '../validation.js';
import type { RecordTemplateRow, TemplateLibraryRow } from '../rows.js';
import type {
  LibraryChange,
  TemplateChoice,
  TemplateDetail,
  TemplateLanguage,
  TemplateLibrary,
  TemplateOrigin,
  TemplateSummary,
  TemplateUpdate,
} from '../shared.js';
import { audit } from './audit.js';
import { mergeText } from './merge.js';
import {
  canSee,
  createRecord,
  getModule,
  getRecord,
  linkRecords,
  updateRecord,
  versionOf,
  type Rec,
} from './records.js';
import { checkedFetch } from './requests.js';
import { getSettings } from './settings.js';
import { TEMPLATE_KEYS } from './template-key.js';

// ----- what a library looks like -----

const LANGUAGES: TemplateLanguage[] = ['en', 'de'];
const InBoth = Type.Object({ en: Type.String({ maxLength: 2000 }), de: Type.String({ maxLength: 2000 }) });
const Words = Type.Array(Type.String({ maxLength: 200 }), { maxItems: 100 });
const Values = Type.Record(Type.String(), Type.String({ maxLength: 100_000 }));
const Content = Type.Object({
  title: Type.String({ minLength: 1, maxLength: 300 }),
  description: Type.String({ maxLength: 2000 }),
  data: Values,
});
const Template = Type.Object({
  id: Type.String({ pattern: '^[a-z][a-z0-9-]{2,60}$' }),
  register: Type.String({ maxLength: 100 }),
  version: Type.Integer({ minimum: 1 }),
  updated: IsoDate,
  topic: Type.String({ maxLength: 100 }),
  controls: Words,
  keywords: Type.Object({ en: Words, de: Words }),
  data: Values,
  texts: Type.Object({ en: Content, de: Content }),
  changes: Type.Optional(InBoth),
});
/** Many small entries for one register, such as the elementary threats. Chosen ones are added, none by itself. */
const Entry = Type.Object({
  key: Type.String({ minLength: 1, maxLength: 60 }),
  data: Type.Record(Type.String(), Type.Union([Type.String({ maxLength: 10_000 }), Type.Number(), Type.Boolean()])),
  texts: Type.Object({
    en: Type.Object({ title: Type.String({ minLength: 1, maxLength: 300 }), data: Values }),
    de: Type.Object({ title: Type.String({ minLength: 1, maxLength: 300 }), data: Values }),
  }),
});
const About = Type.Object({
  title: Type.String({ minLength: 1, maxLength: 300 }),
  description: Type.String({ maxLength: 2000 }),
});
const TemplateSet = Type.Object({
  id: Type.String({ pattern: '^[a-z][a-z0-9-]{2,60}$' }),
  register: Type.String({ maxLength: 100 }),
  version: Type.Integer({ minimum: 1 }),
  updated: IsoDate,
  topic: Type.String({ maxLength: 100 }),
  keywords: Type.Object({ en: Words, de: Words }),
  texts: Type.Object({ en: About, de: About }),
  entries: Type.Array(Entry, { minItems: 1, maxItems: 500 }),
  changes: Type.Optional(InBoth),
});
const Library = Type.Object({
  format: Type.Integer(),
  published: Type.String({ format: 'date-time' }),
  topics: Type.Record(Type.String(), InBoth),
  templates: Type.Array(Template, { maxItems: 2000 }),
  // Versions before 0.41 do not know sets and read past them, so the format stays the same.
  sets: Type.Optional(Type.Array(TemplateSet, { maxItems: 200 })),
});
const Sealed = Type.Object({
  format: Type.Integer(),
  key: Type.String(),
  signature: Type.String(),
  catalogue: Type.String(),
});
type Library = Static<typeof Library>;
type Template = Static<typeof Template>;
type TemplateSet = Static<typeof TemplateSet>;
type Entry = Static<typeof Entry>;
/** The texts of a template as they go into a record, or as they went into it. */
type Texts = { title: string; data: Record<string, string> };

const FORMAT = 1;
const MAX_BYTES = 8 * 1024 * 1024;

function readLibrary(text: string): Library {
  const library: unknown = JSON.parse(text);
  if ((library as { format?: unknown } | null)?.format !== FORMAT)
    throw badRequest('This template library needs a newer version of Stellwerk');
  const problem = problemWith(Library, library);
  if (problem) throw badRequest(`The template library is damaged: ${problem}`);
  return library as Library;
}

// ----- the library in use: the one of the release, or a newer one that an administrator loaded -----

const releaseFile = new URL('../../templates.json', import.meta.url);
let ofRelease: Library | null = null;
let loaded: { at: string; library: Library } | null = null;
type InUse = { library: Library; source: TemplateLibrary['source']; loadedAt: string | null };

function inUse(): InUse {
  ofRelease ??= readLibrary(fs.readFileSync(releaseFile, 'utf8'));
  const row = one<Omit<TemplateLibraryRow, 'id' | 'content'>>(
    'SELECT published, source, loaded_at FROM template_library WHERE id = 1',
  );
  if (!row || Date.parse(row.published) <= Date.parse(ofRelease.published))
    return { library: ofRelease, source: 'release', loadedAt: null };
  if (loaded?.at !== row.loaded_at)
    loaded = {
      at: row.loaded_at,
      library: JSON.parse(one<{ content: string }>('SELECT content FROM template_library WHERE id = 1')!.content),
    };
  return { library: loaded.library, source: row.source as InUse['source'], loadedAt: row.loaded_at };
}

const fieldOf = (mod: ModuleDef, key: string): Field | undefined =>
  mod.fields.find((f) => f.key === key && !f.computed);

/** Whether this version can hold the template: a later one may have registers, fields or choices that are not here. */
function fits(t: Template): boolean {
  const mod = moduleMap.get(t.register);
  if (!mod?.controlled) return false;
  return LANGUAGES.every((l) => {
    const data = { ...t.data, ...t.texts[l].data };
    if (!Object.keys(data).every((k) => mod.controlled!.contentFields.includes(k) && fieldOf(mod, k))) return false;
    try {
      // As a change to an existing record: a field that an administrator added and made mandatory is not the template's.
      validateData(mod, data, {});
      return true;
    } catch {
      return false;
    }
  });
}

/** The same for a set. Its register must not be one of documents: those are made one by one, and reviewed. */
function setFits(s: TemplateSet): boolean {
  const mod = moduleMap.get(s.register);
  if (!mod || mod.controlled) return false;
  return s.entries.every((e) =>
    LANGUAGES.every((l) => {
      const data = { ...e.data, ...e.texts[l].data };
      if (!Object.keys(data).every((k) => fieldOf(mod, k))) return false;
      try {
        validateData(mod, data, {});
        return true;
      } catch {
        return false;
      }
    }),
  );
}

/** Who reads the register, and who may only add to it: the templates say nothing about the records in it. */
const mayUse = (user: AuthUser, register: string) => can(user, `${register}.read`) || can(user, `${register}.create`);

function templateOf(id: string, user: AuthUser): Template {
  const t = inUse().library.templates.find((x) => x.id === id);
  if (!t || !fits(t) || !mayUse(user, t.register)) throw notFound('Template not found');
  return t;
}

function setOf(id: string, user: AuthUser): TemplateSet | null {
  const s = inUse().library.sets?.find((x) => x.id === id);
  return s && setFits(s) && mayUse(user, s.register) ? s : null;
}

// ----- texts -----

const OPEN = /\[\[([^[\]\n]{1,100})\]\]/g;
/** What stands in double brackets in a record and is to be filled in, in its order and as often as it is there. */
function openIn(rec: Pick<Rec, 'title' | 'data'>): string[] {
  const texts = [rec.title, ...Object.values(rec.data)].filter((v): v is string => typeof v === 'string');
  return texts.flatMap((v) => [...v.matchAll(OPEN)].map((m) => m[1]));
}

const textsOf = (t: Template, l: TemplateLanguage): Texts => ({
  title: t.texts[l].title,
  data: { ...t.data, ...t.texts[l].data },
});
/** The name that stands in for `{{org}}`, or something to fill in while the settings have none. */
const organisation = (l: TemplateLanguage) =>
  getSettings().general.orgName.trim() || (l === 'de' ? '[[Name der Organisation]]' : '[[name of the organisation]]');
const named = (text: string, org: string) => text.replaceAll('{{org}}', () => org);
const withName = (t: Texts, org: string): Texts => ({
  title: named(t.title, org),
  data: Object.fromEntries(Object.entries(t.data).map(([k, v]) => [k, named(v, org)])),
});

// ----- searching -----

/** For comparing words: without case and accents, and with ä, ae and a as the same letter. */
const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/([aou])e/g, '$1');

const LETTER = /[\p{L}\p{N}]/u;

/**
 * How well a text holds a word: 2 as a word of its own, 1 somewhere, 0 not at all. Up to three letters count only at
 * the start of a word, or "KI" would be found in "Risiken" and "NDA" in "Standard".
 */
function holds(text: string, word: string): number {
  let best = 0;
  for (let i = text.indexOf(word); i >= 0 && best < 2; i = text.indexOf(word, i + 1)) {
    const starts = !LETTER.test(text[i - 1] ?? '');
    if (starts && !LETTER.test(text[i + word.length] ?? '')) best = 2;
    else if (starts || word.length > 3) best = 1;
  }
  return best;
}

const both = (pick: (l: TemplateLanguage) => string) => plain(LANGUAGES.map(pick).join('\n'));

/** What the words of a search are worth in these places. 0 if one of them is in none of them. */
function points(words: string[], places: [string, number][], controls: string[] = []): number {
  const numbers = controls.flatMap((c) => [c.toLowerCase(), c.toLowerCase().slice(2)]);
  let sum = 0;
  for (const w of words) {
    const here = places.reduce((n, [text, weight]) => n + weight * holds(text, w), 0);
    const found = here + (numbers.includes(w) ? 16 : 0);
    if (!found) return 0;
    sum += found;
  }
  return sum;
}

/** How well a template fits the words of a search, in both languages. */
function score(t: Template, words: string[], topics: Library['topics']): number {
  const mod = getModule(t.register);
  const kind = (l: TemplateLanguage) =>
    [
      mod.label[l],
      topics[t.topic]?.[l] ?? '',
      ...Object.entries(t.data).map(([k, v]) => fieldOf(mod, k)?.options?.find((x) => x.value === v)?.label[l] ?? ''),
    ].join('\n');
  return points(
    words,
    [
      [both((l) => t.texts[l].title), 10],
      [both((l) => t.keywords[l].join('\n')), 6],
      [both(kind), 4],
      [both((l) => t.texts[l].description), 3],
      [both((l) => Object.values(t.texts[l].data).join('\n')), 1],
    ],
    t.controls,
  );
}

function scoreSet(s: TemplateSet, words: string[], topics: Library['topics']): number {
  const mod = getModule(s.register);
  const inside = (l: TemplateLanguage) =>
    s.entries.map((e) => [e.key, e.texts[l].title, ...Object.values(e.texts[l].data)].join('\n')).join('\n');
  return points(words, [
    [both((l) => s.texts[l].title), 10],
    [both((l) => s.keywords[l].join('\n')), 6],
    [both((l) => `${mod.labelPlural[l]}\n${topics[s.topic]?.[l] ?? ''}`), 4],
    [both((l) => s.texts[l].description), 3],
    [both(inside), 1],
  ]);
}

const inBoth = (pick: (l: TemplateLanguage) => string) => ({ en: pick('en'), de: pick('de') });

function summaryOf(t: Template, user: AuthUser): TemplateSummary {
  const records = all<{ record_id: string; version: number }>(
    'SELECT t.record_id, t.version FROM record_templates t JOIN records r ON r.id = t.record_id WHERE t.template_id = ? AND r.module = ? AND r.deleted_at IS NULL ORDER BY r.ref',
    t.id,
    t.register,
  )
    .map((r) => ({ rec: getRecord(r.record_id), version: r.version }))
    .filter(
      ({ rec }) =>
        canSee(user, rec) &&
        (can(user, `${t.register}.read`) || rec.created_by === user.id || rec.owner_id === user.id),
    );
  return {
    id: t.id,
    register: t.register,
    version: t.version,
    updated: t.updated,
    topic: t.topic,
    controls: t.controls,
    data: t.data,
    title: inBoth((l) => t.texts[l].title),
    description: inBoth((l) => t.texts[l].description),
    records: records.map(({ rec, version }) => ({ id: rec.id, ref: rec.ref, title: rec.title, version })),
    entries: null,
  };
}

/**
 * The records that say already what an entry of the set would: those with its code, where the register has one, or with
 * its title in either language. Only what the reader may see counts, so that nobody learns of a record this way.
 */
function thereAlready(s: TemplateSet, user: AuthUser | null): Map<string, Rec> {
  const found = new Map<string, Rec>();
  if (user && !can(user, `${s.register}.read`)) return found;
  const by = new Map<string, string>();
  for (const r of all<{ id: string; title: string; code: unknown }>(
    "SELECT id, title, json_extract(data, '$.code') AS code FROM records WHERE module = ? AND deleted_at IS NULL ORDER BY ref DESC",
    s.register,
  )) {
    by.set(`title ${plain(r.title.trim())}`, r.id);
    if (r.code) by.set(`code ${r.code}`, r.id);
  }
  for (const e of s.entries) {
    const id =
      by.get(`code ${e.data.code}`) ?? LANGUAGES.map((l) => by.get(`title ${plain(e.texts[l].title)}`)).find(Boolean);
    const rec = id && getRecord(id);
    if (rec && (!user || canSee(user, rec))) found.set(e.key, rec);
  }
  return found;
}

const summaryOfSet = (s: TemplateSet, there: number): TemplateSummary => ({
  id: s.id,
  register: s.register,
  version: s.version,
  updated: s.updated,
  topic: s.topic,
  controls: [],
  data: {},
  title: inBoth((l) => s.texts[l].title),
  description: inBoth((l) => s.texts[l].description),
  records: [],
  entries: { total: s.entries.length, there },
});

export function listTemplates(
  query: { q?: string; register?: string; topic?: string },
  user: AuthUser,
): TemplateLibrary {
  const { library, source, loadedAt } = inUse();
  const mine = (t: { register: string }) => !moduleMap.has(t.register) || mayUse(user, t.register);
  const readable = library.templates.filter(mine);
  const readableSets = (library.sets ?? []).filter(mine);
  const usable = readable.filter(fits);
  const usableSets = readableSets.filter(setFits);
  const wanted = (t: { register: string; topic: string }) =>
    (!query.register || t.register === query.register) && (!query.topic || t.topic === query.topic);
  const words = [...new Set(plain(query.q ?? '').split(/[\s,;"]+/))].filter(Boolean).slice(0, 20);
  return {
    templates: [
      ...usable.filter(wanted).map((t) => ({
        points: words.length ? score(t, words, library.topics) : 1,
        summary: () => summaryOf(t, user),
      })),
      ...usableSets.filter(wanted).map((s) => ({
        points: words.length ? scoreSet(s, words, library.topics) : 1,
        summary: () => summaryOfSet(s, thereAlready(s, user).size),
      })),
    ]
      .filter((x) => x.points)
      .sort((a, b) => b.points - a.points)
      .map((x) => x.summary()),
    topics: library.topics,
    published: library.published,
    source,
    loadedAt,
    total: usable.length + usableSets.length,
    leftOut: readable.length + readableSets.length - usable.length - usableSets.length,
    renewable: keys.length > 0,
  };
}

export function templateDetail(id: string, user: AuthUser): TemplateDetail {
  const s = setOf(id, user);
  if (s) {
    const there = thereAlready(s, user);
    return {
      ...summaryOfSet(s, there.size),
      texts: { en: {}, de: {} },
      changes: s.changes ?? null,
      list: s.entries.map((e) => {
        const rec = there.get(e.key);
        return {
          key: e.key,
          title: inBoth((l) => e.texts[l].title),
          data: e.data,
          texts: { en: e.texts.en.data, de: e.texts.de.data },
          there: rec ? { id: rec.id, ref: rec.ref } : null,
        };
      }),
    };
  }
  const t = templateOf(id, user);
  const texts = (l: TemplateLanguage) => withName({ title: '', data: t.texts[l].data }, organisation(l)).data;
  return { ...summaryOf(t, user), texts: { en: texts('en'), de: texts('de') }, changes: t.changes ?? null, list: [] };
}

// ----- making a record -----

/** A draft with the texts of the template, linked to the controls it names as far as the person may do that. */
export function importTemplate(
  id: string,
  input: { language: TemplateLanguage; title?: string | null },
  user: AuthUser,
  actor: Actor,
): { record: Rec; linked: number } {
  const t = templateOf(id, user);
  if (!can(user, `${t.register}.create`)) throw forbidden();
  const org = organisation(input.language);
  const texts = withName(textsOf(t, input.language), org);
  const record = tx(() => {
    const rec = createRecord(
      t.register,
      { title: input.title?.trim() || texts.title, owner_id: user.id, data: texts.data },
      actor,
    );
    run(
      'INSERT INTO record_templates (record_id, template_id, version, language, organisation, texts, imported_by, imported_at) VALUES (?,?,?,?,?,?,?,?)',
      rec.id,
      t.id,
      t.version,
      input.language,
      org,
      JSON.stringify(textsOf(t, input.language)),
      user.id,
      now(),
    );
    audit({
      actor,
      action: 'template.imported',
      entityType: t.register,
      entityId: rec.id,
      summary: `${rec.ref} made from the template ${t.id}, version ${t.version}`,
      details: { template: t.id, version: t.version, language: input.language },
    });
    return rec;
  });
  let linked = 0;
  if (t.controls.length && can(user, `${t.register}.update`) && can(user, 'controls.read')) {
    const found = all<{ id: string }>(
      `SELECT id FROM records WHERE module = 'controls' AND deleted_at IS NULL AND json_extract(data, '$.control_id') IN (${t.controls.map(() => '?').join(',')})`,
      ...t.controls,
    );
    for (const c of found) {
      if (!canSee(user, getRecord(c.id))) continue;
      linkRecords(record.id, c.id, 'related', actor);
      linked++;
    }
  }
  return { record, linked };
}

// ----- adding entries of a set -----

const addEntries = (s: TemplateSet, entries: Entry[], language: TemplateLanguage, actor: Actor): Rec[] =>
  entries.map((e) =>
    createRecord(
      s.register,
      { title: e.texts[language].title, data: { ...e.data, ...e.texts[language].data } },
      actor,
      { bulk: true },
    ),
  );

/**
 * Adds the chosen entries of a set to its register, all of them or none. An entry that is there already is left out,
 * so that doing it twice, or again after the set got new entries, adds only what is missing.
 */
export function importEntries(
  id: string,
  input: { language: TemplateLanguage; entries?: string[] | null },
  user: AuthUser,
  actor: Actor,
): { created: number; skipped: number } {
  const s = setOf(id, user);
  if (!s) throw notFound('There is no set of entries with this id');
  if (!can(user, `${s.register}.create`)) throw forbidden();
  const unknown = (input.entries ?? []).filter((k) => !s.entries.some((e) => e.key === k));
  if (unknown.length) throw badRequest(`entries: ${unknown.join(', ')} is not in this set`);
  const chosen = s.entries.filter((e) => !input.entries || input.entries.includes(e.key));
  if (!chosen.length) throw badRequest('entries: choose at least one');
  const there = thereAlready(s, user);
  const missing = chosen.filter((e) => !there.has(e.key));
  tx(() => {
    addEntries(s, missing, input.language, actor);
    audit({
      actor,
      action: 'template.entries_added',
      entityType: s.register,
      summary: `${missing.length} entries added from the set ${s.id}, version ${s.version}`,
      details: { set: s.id, version: s.version, language: input.language, created: missing.map((e) => e.key) },
    });
  });
  return { created: missing.length, skipped: chosen.length - missing.length };
}

/** Everything the release has for a register, for the demo data. */
export function addAllEntries(register: string, language: TemplateLanguage, actor: Actor): void {
  for (const s of inUse().library.sets ?? []) if (s.register === register) addEntries(s, s.entries, language, actor);
}

// ----- the template behind a record -----

const originRow = (recordId: string) =>
  one<RecordTemplateRow>('SELECT * FROM record_templates WHERE record_id = ?', recordId);

/** The version of the library, if it is newer than the one the record was made from or last compared with. */
function newerThan(row: RecordTemplateRow): Template | null {
  const t = inUse().library.templates.find((x) => x.id === row.template_id);
  return t && t.version > row.version && fits(t) ? t : null;
}

export function originOf(rec: Rec): TemplateOrigin | null {
  const row = originRow(rec.id);
  if (!row) return null;
  const language = row.language as TemplateLanguage;
  const known = inUse().library.templates.find((t) => t.id === row.template_id);
  const t = newerThan(row);
  return {
    id: row.template_id,
    title: known?.texts[language].title ?? null,
    version: row.version,
    language,
    importedAt: row.imported_at,
    importedBy: row.imported_by
      ? (one<{ name: string }>('SELECT name FROM users WHERE id = ?', row.imported_by)?.name ?? null)
      : null,
    open: openIn(rec),
    newer: t && {
      version: t.version,
      updated: t.updated,
      changes: t.changes?.[language] ?? null,
      skipped: (row.skipped ?? 0) >= t.version,
    },
  };
}

/** What a document made from a template still has to say before somebody can review it. Empty for every other one. */
export const openPlaceholders = (rec: Rec): string[] => (originRow(rec.id) ? [...new Set(openIn(rec))] : []);

/**
 * The newer version as it would be in this record. Lines that were there before keep the name of the organisation
 * they got then, or every one of them would count as changed when the name did. New lines get the name of today.
 */
function newTexts(row: RecordTemplateRow, t: Template): { before: Texts; after: Texts } {
  const raw = parse<Texts>(row.texts, { title: '', data: {} });
  const then = row.organisation,
    today = organisation(row.language as TemplateLanguage);
  const next = textsOf(t, row.language as TemplateLanguage);
  const old = new Set([raw.title, ...Object.values(raw.data)].flatMap((v) => v.split('\n')));
  const fill = (text: string) =>
    text
      .split('\n')
      .map((line) => named(line, old.has(line) ? then : today))
      .join('\n');
  return {
    before: withName(raw, then),
    after: {
      title: fill(next.title),
      data: Object.fromEntries(Object.entries(next.data).map(([k, v]) => [k, fill(v)])),
    },
  };
}

function compare(rec: Rec): { row: RecordTemplateRow; template: Template; update: TemplateUpdate } {
  const row = originRow(rec.id);
  if (!row) throw notFound('This record was not made from a template');
  const t = newerThan(row);
  if (!t) throw new HttpError(409, 'There is no newer version of the template');
  const mod = getModule(rec.module);
  const { before, after } = newTexts(row, t);
  const fields: TemplateUpdate['fields'] = [];
  for (const key of mod.controlled!.contentFields) {
    const title = key === 'title';
    const was = title ? before.title : (before.data[key] ?? '');
    const theirs = title ? after.title : (after.data[key] ?? '');
    const mine = String((title ? rec.title : rec.data[key]) ?? '').replace(/\r\n/g, '\n');
    // Not changed in the template, or the record says the same already.
    if (was === theirs || mine === theirs) continue;
    if (mine === was) {
      fields.push({ key, mine, theirs, merged: null, conflicts: [], suggestion: 'theirs' });
      continue;
    }
    const type = title ? 'text' : fieldOf(mod, key)?.type;
    const both = type === 'textarea' || type === 'markdown' ? mergeText(was, mine, theirs) : null;
    if (both && both.text === mine && !both.conflicts.length) continue;
    const merged = both && both.text !== mine && both.text !== theirs ? both.text : null;
    fields.push({
      key,
      mine,
      theirs,
      merged,
      conflicts: both?.conflicts ?? [],
      suggestion: merged !== null ? 'merged' : both?.text === theirs ? 'theirs' : 'mine',
    });
  }
  const language = row.language as TemplateLanguage;
  return {
    row,
    template: t,
    update: {
      from: row.version,
      to: t.version,
      changes: t.changes?.[language] ?? null,
      recordVersion: versionOf(rec.id),
      fields,
    },
  };
}

export const templateUpdate = (rec: Rec): TemplateUpdate => compare(rec).update;

/** Takes over what was chosen from the newer version. A field without a choice follows the suggestion. */
export function applyTemplateUpdate(
  rec: Rec,
  input: { version: number; recordVersion: number; take?: Record<string, TemplateChoice> | null },
  actor: Actor,
): Rec {
  if (rec.status !== 'draft') throw new HttpError(409, 'Only a draft can be changed. Start a revision first.');
  const { row, template, update } = compare(rec);
  if (input.version !== update.to || input.recordVersion !== update.recordVersion)
    throw new HttpError(409, 'The record or the template changed in the meantime. Compare them again.');
  const taken: Record<string, TemplateChoice> = {};
  let title: string | undefined;
  const data: Record<string, unknown> = {};
  for (const f of update.fields) {
    const choice = input.take?.[f.key] ?? f.suggestion;
    if (choice === 'merged' && f.merged === null) throw badRequest(`${f.key}: there is nothing to merge`);
    taken[f.key] = choice;
    if (choice === 'mine') continue;
    const value = choice === 'merged' ? f.merged! : f.theirs;
    if (f.key === 'title') title = value;
    else data[f.key] = value || null;
  }
  return tx(() => {
    const after = updateRecord(rec.id, { title, data }, actor);
    run(
      'UPDATE record_templates SET version = ?, organisation = ?, texts = ?, skipped = NULL, before_revision = COALESCE(before_revision, ?) WHERE record_id = ?',
      template.version,
      row.organisation,
      JSON.stringify(textsOf(template, row.language as TemplateLanguage)),
      JSON.stringify({ version: row.version, organisation: row.organisation, texts: row.texts }),
      rec.id,
    );
    audit({
      actor,
      action: 'template.updated',
      entityType: rec.module,
      entityId: rec.id,
      summary: `${rec.ref} compared with version ${template.version} of the template ${template.id}`,
      details: { template: template.id, from: update.from, to: update.to, taken },
    });
    return after;
  });
}

/** "Not this version": the record no longer points to it. The next version is offered again. */
export function skipTemplateUpdate(rec: Rec, input: { version: number | null }, actor: Actor): void {
  const row = originRow(rec.id);
  if (!row) throw notFound('This record was not made from a template');
  const t = newerThan(row);
  if (input.version !== null && input.version !== t?.version)
    throw new HttpError(409, 'The template changed in the meantime. Look at the record again.');
  run('UPDATE record_templates SET skipped = ? WHERE record_id = ?', input.version, rec.id);
  audit({
    actor,
    action: input.version === null ? 'template.unskipped' : 'template.skipped',
    entityType: rec.module,
    entityId: rec.id,
    summary:
      input.version === null
        ? `${rec.ref}: the newer version of the template ${row.template_id} is offered again`
        : `${rec.ref}: version ${input.version} of the template ${row.template_id} skipped`,
  });
}

/** An approved version fixes what the document began with. */
export function keepTemplateState(recordId: string): void {
  run('UPDATE record_templates SET before_revision = NULL WHERE record_id = ?', recordId);
}
/** A discarded revision takes the texts back, so the comparison goes back with them. */
export function restoreTemplateState(recordId: string): void {
  const was = parse<Pick<RecordTemplateRow, 'version' | 'organisation' | 'texts'> | null>(
    originRow(recordId)?.before_revision,
    null,
  );
  if (!was) return;
  run(
    'UPDATE record_templates SET version = ?, organisation = ?, texts = ?, before_revision = NULL WHERE record_id = ?',
    was.version,
    was.organisation,
    was.texts,
    recordId,
  );
}

// ----- a newer library -----

const PUBLIC_ADDRESS = 'https://eliasthecactus.github.io/stellwerk-templates/v1/catalogue.json';
let address = PUBLIC_ADDRESS;
let keys = TEMPLATE_KEYS;
/** For tests: where the library is published, and the keys it may be signed with. Null puts the real ones back. */
export const setTemplateSource = (to: { address: string; keys: string[] } | null) => {
  address = to?.address ?? PUBLIC_ADDRESS;
  keys = to?.keys ?? TEMPLATE_KEYS;
};

async function fetchLibrary(): Promise<string> {
  let res: Response;
  try {
    res = await checkedFetch(address, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(
      502,
      (err as Error)?.name === 'TimeoutError'
        ? 'GitHub did not answer in time'
        : 'GitHub could not be reached. The server needs access to the internet for it, or load the library from a file.',
    );
  }
  if (!res.ok) throw new HttpError(502, `GitHub answered with an error (${res.status})`);
  return res.text();
}

/** The library inside a sealed file, if the seal is of a known key and fits. */
function unseal(text: string): { library: Library; content: string } {
  if (Buffer.byteLength(text) > MAX_BYTES) throw badRequest('The file is too large for a template library');
  let sealed: unknown;
  try {
    sealed = JSON.parse(text);
  } catch {
    throw badRequest('This file is not a template library');
  }
  if (typeof (sealed as { format?: unknown } | null)?.format === 'number' && (sealed as Library).format > FORMAT)
    throw badRequest('This template library needs a newer version of Stellwerk');
  if (problemWith(Sealed, sealed)) throw badRequest('This file is not a signed template library');
  const { key, signature, catalogue } = sealed as Static<typeof Sealed>;
  const known = keys.map((pem) => crypto.createPublicKey(pem)).find((k) => key === keyId(k));
  if (!known) throw badRequest('The template library is signed with a key this version of Stellwerk does not know');
  if (!crypto.verify(null, Buffer.from(catalogue), known, Buffer.from(signature, 'base64')))
    throw badRequest('The signature of the template library does not fit: the file was changed or is damaged');
  return { library: readLibrary(catalogue), content: catalogue };
}
const keyId = (k: crypto.KeyObject) =>
  crypto
    .createHash('sha256')
    .update(k.export({ type: 'spki', format: 'der' }))
    .digest('hex')
    .slice(0, 16);

/**
 * Looks at the library on GitHub, or in a file, and says what is different. Only with `load` does it take the place of
 * the one here, and then only the one that was looked at (`published`). An older one is refused: it could bring back a
 * template that was withdrawn.
 */
export async function renewLibrary(
  input: { file?: string | null; load?: boolean | null; published?: string | null },
  actor: Actor,
): Promise<LibraryChange> {
  if (!keys.length) throw new HttpError(409, 'This version of Stellwerk cannot load a newer template library');
  const fromFile = typeof input.file === 'string';
  const { library: next, content } = unseal(fromFile ? input.file! : await fetchLibrary());
  const { library: here } = inUse();
  const age = Date.parse(next.published) - Date.parse(here.published);
  if (age < 0 && fromFile) throw new HttpError(409, 'The template library in the file is older than the one here');
  const nameOf = (t: Template | TemplateSet) => ({
    id: t.id,
    title: { en: t.texts.en.title, de: t.texts.de.title },
    version: t.version,
  });
  const everything = (l: Library): (Template | TemplateSet)[] => [...l.templates, ...(l.sets ?? [])];
  const was = new Map(everything(here).map((t) => [t.id, t]));
  const will = new Set(everything(next).map((t) => t.id));
  const newer = age > 0;
  const change: LibraryChange = {
    published: next.published,
    newer,
    loaded: false,
    added: newer
      ? everything(next)
          .filter((t) => !was.has(t.id))
          .map(nameOf)
      : [],
    changed: newer
      ? everything(next)
          .filter((t) => (was.get(t.id)?.version ?? t.version) < t.version)
          .map((t) => ({ ...nameOf(t), from: was.get(t.id)!.version, changes: t.changes ?? null }))
      : [],
    removed: newer
      ? everything(here)
          .filter((t) => !will.has(t.id))
          .map(nameOf)
      : [],
  };
  if (!input.load || !newer) return change;
  if (input.published !== next.published)
    throw new HttpError(409, 'A different template library was published in the meantime. Look at it again.');
  tx(() => {
    run(
      `INSERT INTO template_library (id, published, source, loaded_at, content) VALUES (1,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET published = excluded.published, source = excluded.source, loaded_at = excluded.loaded_at, content = excluded.content`,
      next.published,
      fromFile ? 'file' : 'online',
      now(),
      content,
    );
    audit({
      actor,
      action: 'template-library.loaded',
      entityType: 'settings',
      entityId: 'templates',
      summary: `Template library of ${next.published.slice(0, 10)} loaded ${fromFile ? 'from a file' : 'from GitHub'}`,
      details: {
        added: change.added.map((t) => t.id),
        changed: change.changed.map((t) => t.id),
        removed: change.removed.map((t) => t.id),
      },
    });
  });
  return { ...change, loaded: true };
}
