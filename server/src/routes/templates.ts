import { Type } from 'typebox';
import type { FastifyRequest } from 'fastify';
import { actorOf, authed, need } from '../http.js';
import { IdOf, Loose, Nullable, OneOf, RecordParams, created, type App } from '../schemas.js';
import {
  applyTemplateUpdate,
  importEntries,
  importTemplate,
  listTemplates,
  originOf,
  renewLibrary,
  skipTemplateUpdate,
  templateDetail,
  templateUpdate,
} from '../services/templates.js';
import { readable } from './records.js';

const TemplateParams = Type.Object({ id: IdOf('The id of the template, such as playbook-ransomware') });
const Search = Type.Object({
  q: Type.Optional(
    Type.String({
      maxLength: 300,
      description: 'Words that must all be in the template, in German or English, or the number of a control',
    }),
  ),
  register: Type.Optional(Type.String({ maxLength: 100, description: 'Only templates for this register' })),
  topic: Type.Optional(Type.String({ maxLength: 100, description: 'Only templates of this topic' })),
});
const Import = Type.Object({
  language: OneOf(['en', 'de'], 'The language of the record'),
  title: Loose('The title of the record. Left out, null or empty: the title of the template'),
});
const Entries = Type.Object({
  language: OneOf(['en', 'de'], 'The language of the records'),
  entries: Type.Optional(
    Nullable(Type.Array(Type.String(), { maxItems: 500 }), 'The `key` of each entry wanted. Left out or null: all'),
  ),
});
const Renewal = Type.Object({
  file: Loose('The text of a library file. Left out or null: the library is fetched from GitHub'),
  load: Type.Optional(
    Nullable(
      Type.Boolean(),
      'true: take the library over. Left out, null or false: only say what is different. Nothing is changed',
    ),
  ),
  published: Loose('With `load`: the `published` of the answer before, so that what is loaded is what was looked at'),
});
const Choice = OneOf(
  ['mine', 'merged', 'theirs'],
  '`mine`: the text stays. `merged`: both changes together. `theirs`: the text of the template',
);
const Takeover = Type.Object({
  version: Type.Integer({ description: 'The version of the template that was compared (`to`)' }),
  recordVersion: Type.Integer({ description: 'The `recordVersion` of the comparison' }),
  take: Type.Optional(
    Nullable(Type.Record(Type.String(), Choice), 'The choice by field. A field left out follows the suggestion'),
  ),
});
const Skip = Type.Object({
  version: Nullable(Type.Integer(), 'The version that is not wanted. Null: offer it again'),
});

/** The template library, and the template behind a record. */
export function registerTemplateRoutes(app: App): void {
  const tags = ['Templates'];

  const list = {
    tags,
    summary: 'The templates of the library, the best match first',
    description: 'Only templates for registers the user may read or create records in.',
    querystring: Search,
  };
  app.get('/api/templates', { schema: list }, async (req) => listTemplates(req.query, authed(req)));

  const detail = { tags, summary: 'A template with its texts in both languages', params: TemplateParams };
  app.get('/api/templates/:id', { schema: detail }, async (req) => templateDetail(req.params.id, authed(req)));

  const make = {
    tags,
    summary: 'Make a record from a template',
    description:
      'The record is a draft that belongs to the caller. It is linked to the controls the template names, if the caller may change records of its register and read controls. Needs the permission to create records there.',
    params: TemplateParams,
    body: Import,
    answers: created('The record, and how many controls were linked'),
  };
  app.post('/api/templates/:id/import', { schema: make }, async (req, reply) => {
    const made = importTemplate(req.params.id, req.body, authed(req), actorOf(req));
    reply.code(201);
    return made;
  });

  const addSet = {
    tags,
    summary: 'Add entries of a set to its register, such as threats to the threat catalogue',
    description:
      'Entries that are there already, by their code or their title, are left out. Needs the permission to create records in the register.',
    params: TemplateParams,
    body: Entries,
    answers: { 200: 'How many records were created, and how many were there already' },
  };
  app.post('/api/templates/:id/entries', { schema: addSet }, async (req) =>
    importEntries(req.params.id, req.body, authed(req), actorOf(req)),
  );

  const renew = {
    tags,
    summary: 'Look at a newer library on GitHub or in a file, and load it',
    description:
      'The only call that makes the server ask GitHub for templates; it is never made by itself. The library must be signed with a key this version knows. Records made from templates stay as they are. Needs the permission to administer settings.',
    body: Renewal,
    answers: { 200: 'What the library brings, and whether it was loaded' },
  };
  app.post('/api/templates/library', { schema: renew }, async (req) => {
    need(req, 'admin.settings');
    return renewLibrary(req.body, actorOf(req));
  });

  // ----- the template behind a record -----

  const base = '/api/records/:module/:id/template';
  /** The record a request is about, for somebody who may read it, or change it too. */
  const target = (req: FastifyRequest, { module, id }: { module: string; id: string }, change = false) => {
    need(req, `${module}.read`, `${module}.create`);
    if (change) need(req, `${module}.update`);
    return readable(req, id, module);
  };
  const origin = {
    tags,
    summary: 'The template a record was made from, and whether there is a newer version. Null for any other record',
    params: RecordParams,
  };
  app.get(base, { schema: origin }, async (req, reply) => {
    // `null` would be sent as an empty body.
    return reply.type('application/json').send(JSON.stringify(originOf(target(req, req.params))));
  });

  const comparison = {
    tags,
    summary: 'Compare a record with the newer version of its template, field by field',
    description: 'Only the fields the template changed and the record does not say already. Nothing is changed.',
    params: RecordParams,
  };
  app.get(`${base}/update`, { schema: comparison }, async (req) => templateUpdate(target(req, req.params)));

  const take = {
    tags,
    summary: 'Take over what was chosen from the newer version of the template',
    description: 'Only for a draft. An approved document needs a revision first, and a new approval afterwards.',
    params: RecordParams,
    body: Takeover,
    answers: { 200: 'The record as it is now' },
  };
  app.post(`${base}/update`, { schema: take }, async (req) =>
    applyTemplateUpdate(target(req, req.params, true), req.body, actorOf(req)),
  );

  const skip = {
    tags,
    summary: 'Skip the newer version of the template, or offer it again',
    params: RecordParams,
    body: Skip,
    answers: { 200: 'The template of the record, as it is now' },
  };
  app.post(`${base}/skip`, { schema: skip }, async (req) => {
    const rec = target(req, req.params, true);
    skipTemplateUpdate(rec, req.body, actorOf(req));
    return originOf(rec);
  });
}
