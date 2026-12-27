import type { FastifyInstance } from 'fastify';
import { actorOf, authed, can, need } from '../http.js';
import { importStarter, obligationCoverage, STARTER_CHECKED, STARTER_OBLIGATIONS } from '../services/context.js';
import { decideException, exceptionState, exceptionsFor, renewException } from '../services/exceptions.js';
import { activityState, dpiaState, signOffDpia } from '../services/privacy.js';
import { protectionOf } from '../services/protection.js';
import { readinessOf } from '../services/continuity.js';
import { createRecord, linkRecords, linksOf } from '../services/records.js';
import { badRequest } from '../http.js';
import { readable } from './records.js';

/** Exceptions with their sealed decisions, and the context of the organisation (issues, interested parties, obligations). */
export function registerContextRoutes(app: FastifyInstance): void {
  // ----- business continuity -----
  app.get('/api/bia/:id/readiness', async (req) => {
    const user = need(req, 'bia.read');
    return readinessOf(readable(req, (req.params as any).id, 'bia').id, user);
  });
  /** The exercises of a plan, the newest first, as far as this person may see them. */
  app.get('/api/bc_plans/:id/exercises', async (req) => {
    const user = need(req, 'bc_plans.read');
    const plan = readable(req, (req.params as any).id, 'bc_plans');
    if (!can(user, 'bc_exercises.read')) return [];
    return linksOf(plan.id, user)
      .filter((l) => l.record.module === 'bc_exercises' && l.relation === 'tests')
      .flatMap((l) => {
        try {
          return [readable(req, l.record.id, 'bc_exercises')];
        } catch {
          return [];
        }
      })
      .map((x) => ({
        id: x.id,
        ref: x.ref,
        title: x.title,
        status: x.status,
        kind: x.data.kind ?? null,
        planned_for: x.data.planned_for ?? null,
        held_on: x.data.held_on ?? null,
        result: x.data.result ?? null,
        achieved_rto_hours: x.data.achieved_rto_hours ?? null,
        achieved_rpo_hours: x.data.achieved_rpo_hours ?? null,
      }))
      .sort((a, b) => String(b.held_on ?? b.planned_for ?? '').localeCompare(String(a.held_on ?? a.planned_for ?? '')));
  });
  /** Plans or records an exercise of this plan in one step: the exercise is created and linked with "tests". */
  app.post('/api/bc_plans/:id/exercises', async (req, reply) => {
    need(req, 'bc_exercises.create');
    const plan = readable(req, (req.params as any).id, 'bc_plans');
    const b = (req.body ?? {}) as any;
    if (b.status !== undefined && !['planned', 'held'].includes(b.status))
      throw badRequest('status must be planned or held');
    const actor = actorOf(req);
    const ex = createRecord(
      'bc_exercises',
      {
        title: b.title || `Exercise of ${plan.ref}`,
        status: b.status ?? 'planned',
        owner_id: b.owner_id ?? plan.owner_id ?? undefined,
        data: b.data ?? {},
      },
      actor,
    );
    linkRecords(ex.id, plan.id, 'tests', actor);
    reply.code(201);
    return ex;
  });

  // ----- data protection and protection needs -----
  app.get('/api/dpias/:id/sign-off', async (req) => {
    const user = need(req, 'dpias.read');
    return dpiaState(readable(req, (req.params as any).id, 'dpias').id, user);
  });
  app.post('/api/dpias/:id/sign-off', async (req) => {
    const user = need(req, 'dpias.read');
    const rec = readable(req, (req.params as any).id, 'dpias');
    return signOffDpia(rec.id, (req.body || {}) as any, user, actorOf(req));
  });
  app.get('/api/processing_activities/:id/dpia', async (req) => {
    const user = need(req, 'processing_activities.read');
    return activityState(readable(req, (req.params as any).id, 'processing_activities').id, user);
  });
  app.get('/api/assets/:id/protection', async (req) => {
    const user = need(req, 'assets.read');
    return protectionOf(readable(req, (req.params as any).id, 'assets').id, user);
  });

  app.get('/api/exceptions/:id/approval', async (req) =>
    exceptionState(readable(req, (req.params as any).id, 'exceptions').id, authed(req)),
  );
  app.post('/api/exceptions/:id/decision', async (req) => {
    const rec = readable(req, (req.params as any).id, 'exceptions');
    return decideException(rec.id, (req.body || {}) as any, authed(req), actorOf(req));
  });
  app.post('/api/exceptions/:id/renew', async (req, reply) => {
    need(req, 'exceptions.create');
    const rec = readable(req, (req.params as any).id, 'exceptions');
    reply.code(201);
    return renewException(rec.id, actorOf(req));
  });
  /** The exceptions that exempt a policy or control. Only for people who may read exceptions. */
  app.get('/api/records/:module/:id/exceptions', async (req) => {
    const user = need(req, 'exceptions.read');
    const { module, id } = req.params as { module: string; id: string };
    return exceptionsFor(readable(req, id, module).id, user);
  });

  app.get('/api/obligations/:id/coverage', async (req) => {
    need(req, 'frameworks.read', 'frameworks.manage');
    return obligationCoverage(readable(req, (req.params as any).id, 'obligations').id);
  });
  app.get('/api/obligations/starter', async (req) => {
    need(req, 'obligations.read');
    return { checked: STARTER_CHECKED, items: STARTER_OBLIGATIONS };
  });
  app.post('/api/obligations/starter', async (req) => {
    need(req, 'obligations.create');
    return importStarter(actorOf(req));
  });
}
