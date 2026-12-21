import type { FastifyInstance } from 'fastify';
import { actorOf, authed, need } from '../http.js';
import { importStarter, obligationCoverage, STARTER_CHECKED, STARTER_OBLIGATIONS } from '../services/context.js';
import { decideException, exceptionState, exceptionsFor, renewException } from '../services/exceptions.js';
import { readable } from './records.js';

/** Exceptions with their sealed decisions, and the context of the organisation (issues, interested parties, obligations). */
export function registerContextRoutes(app: FastifyInstance): void {
  app.get('/api/exceptions/:id/approval', async (req) => exceptionState(readable(req, (req.params as any).id, 'exceptions').id, authed(req)));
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
    need(req, 'exceptions.read');
    const { module, id } = req.params as { module: string; id: string };
    return exceptionsFor(readable(req, id, module).id);
  });

  app.get('/api/obligations/:id/coverage', async (req) => {
    need(req, 'frameworks.read', 'frameworks.manage');
    return obligationCoverage(readable(req, (req.params as any).id, 'obligations').id);
  });
  app.get('/api/obligations/starter', async (req) => { need(req, 'obligations.read'); return { checked: STARTER_CHECKED, items: STARTER_OBLIGATIONS }; });
  app.post('/api/obligations/starter', async (req) => { need(req, 'obligations.create'); return importStarter(actorOf(req)); });
}
