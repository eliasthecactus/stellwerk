import { testM365 } from '../services/kpis.js';
import { searchPeople } from '../services/assetReviews.js';
import { Type } from 'typebox';
import { actorOf, authed, can, forbidden, need, type AuthUser } from '../http.js';
import { IdOf, Loose, Nullable, RecordParams, Reference, shape, type App } from '../schemas.js';
import { audit } from '../services/audit.js';
import { AI_ACTIONS, aiStatus, assist, testAi } from '../services/ai.js';
import {
  addRef,
  getRef,
  integrationStatus,
  refreshRefs,
  refsOf,
  removeRef,
  searchExternal,
  setRefRole,
  SOURCES,
  testIntegration,
} from '../services/integrations.js';
import { getModule, linksOf, type Rec } from '../services/records.js';
import { getSettings } from '../services/settings.js';
import { chatAllowed } from '../services/knowledge.js';
import { testTenable } from '../services/tenable.js';
import { readable } from './records.js';

const clip = (v: unknown, max = 1500): string => {
  const s =
    v === null || v === undefined
      ? ''
      : Array.isArray(v)
        ? v.join(', ')
        : typeof v === 'object'
          ? JSON.stringify(v)
          : String(v);
  return s.length > max ? s.slice(0, max) + ' …' : s;
};

/** What the model gets to know about the record: its other fields, and the titles of linked records the user may read. */
export function recordContext(
  user: AuthUser,
  moduleKey: string,
  field: string,
  rec: Rec | null,
  draft: { title?: unknown; status?: unknown; data?: unknown },
): string {
  const m = getModule(moduleKey);
  const data: Record<string, unknown> = {
    ...rec?.data,
    ...(draft.data && typeof draft.data === 'object' ? (draft.data as object) : {}),
  };
  const lines = [`Register: ${m.label.en}`];
  if (rec) lines.push(`Reference: ${rec.ref}`);
  const title = clip(draft.title ?? rec?.title, 300);
  if (title) lines.push(`Title: ${title}`);
  const status = clip(draft.status ?? rec?.status, 60);
  if (status) lines.push(`Status: ${m.statuses.find((s) => s.value === status)?.label.en ?? status}`);
  for (const f of m.fields) {
    if (f.key === field) continue;
    const raw = data[f.key];
    if (raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && !raw.length)) continue;
    const shown = f.options && !Array.isArray(raw) ? (f.options.find((o) => o.value === raw)?.label.en ?? raw) : raw;
    lines.push(`${f.label.en}: ${clip(shown)}`);
  }
  if (rec) {
    const links = linksOf(rec.id, user)
      .filter((l) => can(user, `${l.record.module}.read`))
      .slice(0, 20);
    if (links.length)
      lines.push(
        'Linked records:',
        ...links.map((l) => `- ${l.record.ref} (${l.record.module}, ${l.relation}): ${clip(l.record.title, 200)}`),
      );
    const refs = refsOf(rec.id).slice(0, 20);
    if (refs.length)
      lines.push('External references:', ...refs.map((r) => `- ${r.source} ${r.kind}: ${clip(r.title, 200)}`));
  }
  return lines.join('\n');
}

export const canEditSomething = (user: AuthUser) =>
  user.permissions.some((p) => p === '*' || p.endsWith('.*') || p.endsWith('.update'));

/** One of these words. */
const OneOf = <const T extends readonly string[]>(words: T, description: string) =>
  Type.Union(
    words.map((w: T[number]) => Type.Literal(w)),
    { description },
  );

const tags = ['Integrations'];
const SourceParams = Type.Object({
  source: OneOf(Object.keys(SOURCES), 'The other system: d3 (d.3), topdesk (TOPdesk) or tenable (Tenable)'),
});
const ExternalSearch = Type.Object({
  kind: Type.String({
    description: 'What to search for: document in d3, asset or incident in topdesk, vulnerability or asset in tenable',
  }),
  q: Type.Optional(
    Type.String({ description: 'The words to search for, at most 200 characters. Fewer than 2 find nothing' }),
  ),
});
const PeopleSearch = Type.Object({
  q: Type.Optional(
    Type.String({
      description: 'Part of a name or of an email address. Fewer than 2 characters find nothing, and 80 at most count',
    }),
  ),
});
const ReferenceParams = Type.Object({ id: IdOf('The id of the reference, as the references of a record list it') });
const Role = Type.Object({
  role: Nullable(
    Type.Literal('source'),
    'source: the d.3 document is the file the policy is kept in. null: it no longer is',
  ),
});
const Assist = Type.Object({
  action: OneOf(
    AI_ACTIONS,
    'What to do with the text. draft writes a first version from the context, custom does what `instruction` says',
  ),
  text: Type.Optional(
    Type.String({
      description:
        'The text of the field as it stands, at most 20,000 characters. Needed for everything but draft and custom',
    }),
  ),
  instruction: Loose(
    'What else to mind. For custom: what to do, and then it is needed. At most 1000 characters, more is cut off',
  ),
  module: Loose(
    'The key of the register the text belongs to, such as risks. The model then gets to know the register, and with `recordId` or `draft` the record',
  ),
  recordId: Loose('With `module`: the id of the record, or its reference such as RSK-0001. Left out for a new record'),
  field: Loose('With `module`: the key of the field the text is for, or title. Its other fields are the context'),
  fieldLabel: Loose(
    'What the field is called, where `module` and `field` do not say it. At most 120 characters, more is cut off',
  ),
  draft: Type.Optional(
    Nullable(
      Type.Object({
        title: Loose('The title as it stands in the form'),
        status: Loose('The status as it stands in the form'),
        data: Type.Optional(
          Nullable(Type.Record(Type.String(), Type.Unknown()), 'The fields as they stand in the form, by key'),
        ),
      }),
      'With `module`: what the form holds and is not saved yet. It counts before what the record holds',
    ),
  ),
});
const IntegrationTest = Type.Object({
  source: OneOf(
    ['d3', 'topdesk', 'm365', 'tenable'],
    'The connection to check: d.3, TOPdesk, Microsoft 365 or Tenable',
  ),
});

const references = { description: 'References', schema: { type: 'array', items: shape('ExternalReference') } };

export function registerIntegrationRoutes(app: App): void {
  const status = {
    summary: 'Which connections are switched on (AI, d.3, TOPdesk, Tenable)',
    tags,
    answers: { 200: { description: 'Status', schema: { type: 'object' } } },
  };
  /** What is switched on, so the interface knows which buttons to show. Carries no addresses or secrets. */
  app.get('/api/integrations', { schema: status }, async (req) => {
    const user = authed(req);
    const ai = aiStatus();
    const s = getSettings();
    const context = ai.enabled && s.ai.shareContext;
    // `chat` is what the navigation goes by: the chat is set up and switched on for this person.
    return {
      ai: { enabled: ai.enabled, actions: AI_ACTIONS, context, chat: context && chatAllowed(user) },
      ...integrationStatus(),
      m365: { enabled: s.integrations.m365.enabled && !!s.integrations.m365.tenantId },
    };
  });

  const externalSearch = {
    summary: 'Search documents in d.3, assets and tickets in TOPdesk, or vulnerabilities and assets in Tenable',
    tags,
    params: SourceParams,
    querystring: ExternalSearch,
    answers: {
      200: {
        description: 'Matches',
        schema: { type: 'object', properties: { items: { type: 'array', items: shape('ExternalReference') } } },
      },
    },
  };
  app.get('/api/integrations/:source/search', { schema: externalSearch }, async (req) => {
    // Search results come with the rights of the service account, so only people who can edit records may search.
    if (!canEditSomething(authed(req))) throw forbidden();
    return { items: await searchExternal(req.params.source, req.query.kind, req.query.q ?? '') };
  });

  const peopleSearch = {
    summary:
      'People for a field that names people: users, and people of the Microsoft 365 tenant when that connection is on',
    querystring: PeopleSearch,
  };
  /** People for a field that names people: users, and the Microsoft 365 tenant when that connection is on. */
  app.get('/api/people/search', { schema: peopleSearch }, async (req) => {
    // The tenant is searched with the rights of the service account, so only people who can edit records may search.
    if (!canEditSomething(authed(req))) throw forbidden();
    return searchPeople(req.query.q ?? '');
  });

  const ofRecord = {
    summary: 'External references of a record',
    tags,
    params: RecordParams,
    answers: { 200: references },
  };
  app.get('/api/records/:module/:id/references', { schema: ofRecord }, async (req) =>
    refsOf(readable(req, req.params.id, req.params.module).id),
  );

  const newReference = {
    summary: 'Reference a d.3 document, a TOPdesk asset or ticket, or a Tenable vulnerability or asset',
    description:
      'Only the reference is stored. Give `lookup` (id, ticket number, asset name, Tenable plugin ID or a pasted link) to have the object fetched from the other system, or `external_id` and `title` from a search result.',
    tags,
    params: RecordParams,
    body: Reference,
    answers: { 201: { description: 'Created', schema: shape('ExternalReference') } },
  };
  app.post('/api/records/:module/:id/references', { schema: newReference }, async (req, reply) => {
    const rec = readable(req, req.params.id, req.params.module);
    if (!can(authed(req), `${rec.module}.update`)) throw forbidden();
    const ref = await addRef(rec.id, req.body, actorOf(req));
    reply.code(201);
    return ref;
  });

  const refresh = {
    summary: 'Check the references of a record',
    description:
      'Reads the referenced d.3 documents and TOPdesk assets and tickets again, at most every 15 minutes per reference, and never writes to d.3 or TOPdesk. What is found refreshes the copy kept here. What the other system no longer has gets `gone_at` and keeps its last copy. The server also checks every reference once a day in the background.',
    tags,
    params: RecordParams,
    answers: { 200: references },
  };
  /** Reads the referenced d.3 documents and TOPdesk objects again and returns the references, with the copy kept here for what is gone. */
  app.post(
    '/api/records/:module/:id/references/refresh',
    { schema: refresh, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req) => refreshRefs(readable(req, req.params.id, req.params.module).id),
  );

  const role = {
    summary: 'Mark a d.3 document as the source of a policy',
    description:
      'A policy has at most one source document, so the mark moves from the previous one. Its d.3 version and state are compared with the policy in the gap checks. `null` takes the mark away.',
    tags,
    params: ReferenceParams,
    body: Role,
    answers: { 200: { description: 'Reference', schema: shape('ExternalReference') } },
  };
  /** Marks a d.3 document on a policy as the file the policy is kept in, or takes the mark away. */
  app.put('/api/references/:id/role', { schema: role }, async (req) => {
    const user = authed(req);
    const ref = getRef(req.params.id);
    const rec = readable(req, ref.record_id);
    if (!can(user, `${rec.module}.update`)) throw forbidden();
    return setRefRole(ref.id, req.body.role, actorOf(req));
  });

  const removal = {
    summary: 'Remove an external reference',
    tags,
    params: ReferenceParams,
    answers: { 200: { description: 'Deleted', schema: { type: 'object' } } },
  };
  app.delete('/api/references/:id', { schema: removal }, async (req) => {
    const user = authed(req);
    const ref = getRef(req.params.id);
    const rec = readable(req, ref.record_id);
    if (!can(user, `${rec.module}.update`)) throw forbidden();
    removeRef(ref.id, actorOf(req));
    return { ok: true };
  });

  const assistance = {
    summary: 'Rewrite, expand, shorten or draft the text of a field',
    description:
      'Returns the new text and saves nothing. With `module` and `recordId` the other fields of the record and its links are given to the model as context, unless sharing the context is switched off in the settings.',
    body: Assist,
    answers: {
      200: {
        description: 'Text',
        schema: { type: 'object', properties: { text: { type: 'string' }, model: { type: 'string' } } },
      },
    },
  };
  /** Rewrites, expands, shortens or drafts the text of one field. Nothing is saved: the caller decides what to do with the answer. */
  app.post(
    '/api/ai/assist',
    { schema: assistance, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req) => {
      const user = authed(req);
      const { action, text, instruction, module, recordId, draft } = req.body;
      let context = '';
      let fieldLabel = (req.body.fieldLabel ?? '').slice(0, 120);
      if (module) {
        const m = getModule(module);
        if (!can(user, `${m.key}.update`) && !can(user, `${m.key}.create`)) throw forbidden();
        const field = req.body.field ?? '';
        const rec = recordId ? readable(req, recordId, m.key) : null;
        fieldLabel = m.fields.find((f) => f.key === field)?.label.en ?? (field === 'title' ? 'Title' : fieldLabel);
        if (getSettings().ai.shareContext) context = recordContext(user, m.key, field, rec, draft ?? {});
      }
      return assist({ action, text: text ?? '', instruction: instruction ?? undefined, fieldLabel, context });
    },
  );

  const aiTest = { summary: 'Check the connection to the AI provider' };
  app.post('/api/admin/settings/test-ai', { schema: aiTest }, async (req) => {
    need(req, 'admin.settings');
    return testAi();
  });

  const integrationTest = {
    summary: 'Check the connection to d.3, TOPdesk, Microsoft 365 or Tenable',
    body: IntegrationTest,
  };
  app.post('/api/admin/settings/test-integration', { schema: integrationTest }, async (req) => {
    need(req, 'admin.settings');
    const { source } = req.body;
    const res =
      source === 'm365' ? await testM365() : source === 'tenable' ? await testTenable() : await testIntegration(source);
    audit({ actor: actorOf(req), action: 'integration.tested', entityType: 'settings', summary: source });
    return res;
  });
}
