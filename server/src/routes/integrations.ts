import { testM365 } from '../services/kpis.js';
import { searchPeople } from '../services/assetReviews.js';
import type { FastifyInstance } from 'fastify';
import { actorOf, authed, badRequest, can, forbidden, need, type AuthUser } from '../http.js';
import { audit } from '../services/audit.js';
import { AI_ACTIONS, aiStatus, assist, testAi, type AiAction } from '../services/ai.js';
import {
  addRef,
  getRef,
  integrationStatus,
  refreshRefs,
  refsOf,
  removeRef,
  searchExternal,
  setRefRole,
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

export function registerIntegrationRoutes(app: FastifyInstance): void {
  /** What is switched on, so the interface knows which buttons to show. Carries no addresses or secrets. */
  app.get('/api/integrations', async (req) => {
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

  app.get('/api/integrations/:source/search', async (req) => {
    // Search results come with the rights of the service account, so only people who can edit records may search.
    if (!canEditSomething(authed(req))) throw forbidden();
    const { source } = req.params as { source: string };
    const q = req.query as { kind?: string; q?: string };
    return { items: await searchExternal(source, String(q.kind ?? ''), String(q.q ?? '')) };
  });

  /** People for a field that names people: users, and the Microsoft 365 tenant when that connection is on. */
  app.get('/api/people/search', async (req) => {
    // The tenant is searched with the rights of the service account, so only people who can edit records may search.
    if (!canEditSomething(authed(req))) throw forbidden();
    return searchPeople(String((req.query as { q?: string }).q ?? ''));
  });

  app.get('/api/records/:module/:id/references', async (req) => {
    const { module, id } = req.params as { module: string; id: string };
    return refsOf(readable(req, id, module).id);
  });

  app.post('/api/records/:module/:id/references', async (req, reply) => {
    const { module, id } = req.params as { module: string; id: string };
    const rec = readable(req, id, module);
    if (!can(authed(req), `${rec.module}.update`)) throw forbidden();
    const ref = await addRef(rec.id, (req.body || {}) as any, actorOf(req));
    reply.code(201);
    return ref;
  });

  /** Reads the referenced d.3 documents and TOPdesk objects again and returns the references, with the copy kept here for what is gone. */
  app.post(
    '/api/records/:module/:id/references/refresh',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req) => {
      const { module, id } = req.params as { module: string; id: string };
      return refreshRefs(readable(req, id, module).id);
    },
  );

  /** Marks a d.3 document on a policy as the file the policy is kept in, or takes the mark away. */
  app.put('/api/references/:id/role', async (req) => {
    const user = authed(req);
    const ref = getRef((req.params as { id: string }).id);
    const rec = readable(req, ref.record_id);
    if (!can(user, `${rec.module}.update`)) throw forbidden();
    const role = ((req.body || {}) as { role?: unknown }).role;
    return setRefRole(ref.id, role === undefined ? null : role, actorOf(req));
  });

  app.delete('/api/references/:id', async (req) => {
    const user = authed(req);
    const ref = getRef((req.params as { id: string }).id);
    const rec = readable(req, ref.record_id);
    if (!can(user, `${rec.module}.update`)) throw forbidden();
    removeRef(ref.id, actorOf(req));
    return { ok: true };
  });

  /** Rewrites, expands, shortens or drafts the text of one field. Nothing is saved: the caller decides what to do with the answer. */
  app.post('/api/ai/assist', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const user = authed(req);
    const body = (req.body || {}) as any;
    const action = String(body.action ?? '') as AiAction;
    let context = '';
    let fieldLabel = typeof body.fieldLabel === 'string' ? body.fieldLabel.slice(0, 120) : '';
    if (typeof body.module === 'string' && body.module) {
      const m = getModule(body.module);
      if (!can(user, `${m.key}.update`) && !can(user, `${m.key}.create`)) throw forbidden();
      const field = typeof body.field === 'string' ? body.field : '';
      const rec = typeof body.recordId === 'string' && body.recordId ? readable(req, body.recordId, m.key) : null;
      fieldLabel = m.fields.find((f) => f.key === field)?.label.en ?? (field === 'title' ? 'Title' : fieldLabel);
      if (getSettings().ai.shareContext)
        context = recordContext(
          user,
          m.key,
          field,
          rec,
          body.draft && typeof body.draft === 'object' ? body.draft : {},
        );
    }
    if (body.text !== undefined && typeof body.text !== 'string') throw badRequest('text must be text');
    return assist({ action, text: body.text ?? '', instruction: body.instruction, fieldLabel, context });
  });

  app.post('/api/admin/settings/test-ai', async (req) => {
    need(req, 'admin.settings');
    return testAi();
  });

  app.post('/api/admin/settings/test-integration', async (req) => {
    need(req, 'admin.settings');
    const source = String((req.body as any)?.source ?? '');
    const res =
      source === 'm365' ? await testM365() : source === 'tenable' ? await testTenable() : await testIntegration(source);
    audit({
      actor: actorOf(req),
      action: 'integration.tested',
      entityType: 'settings',
      summary: String((req.body as any)?.source),
    });
    return res;
  });
}
