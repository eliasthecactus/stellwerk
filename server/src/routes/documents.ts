import type { FastifyInstance } from 'fastify';
import { parse } from '../db.js';
import { actorOf, authed, need } from '../http.js';
import {
  approveDocument,
  backToDraft,
  confirmUnchanged,
  discardRevision,
  documentState,
  getPublished,
  retireDocument,
  startRevision,
  submitForReview,
} from '../services/documents.js';
import { readable } from './records.js';

/** Document control: the lifecycle of a controlled document and its published versions. */
export function registerDocumentRoutes(app: FastifyInstance): void {
  const base = '/api/records/:module/:id/document';
  const target = (req: any) => {
    const { module, id } = req.params as { module: string; id: string };
    need(req, `${module}.read`);
    return { module, id: readable(req, id, module).id };
  };
  app.get(base, async (req) => {
    const t = target(req);
    return documentState(t.module, t.id, authed(req));
  });
  app.post(`${base}/submit`, async (req) => {
    const t = target(req);
    return submitForReview(t.module, t.id, (req.body || {}) as any, authed(req), actorOf(req));
  });
  app.post(`${base}/withdraw`, async (req) => {
    const t = target(req);
    need(req, `${t.module}.update`);
    return backToDraft(t.module, t.id, authed(req), actorOf(req));
  });
  app.post(`${base}/approve`, async (req) => {
    const t = target(req);
    return approveDocument(t.module, t.id, (req.body || {}) as any, authed(req), actorOf(req));
  });
  app.post(`${base}/revise`, async (req) => {
    const t = target(req);
    return startRevision(t.module, t.id, (req.body || {}) as any, authed(req), actorOf(req));
  });
  app.post(`${base}/discard`, async (req) => {
    const t = target(req);
    return discardRevision(t.module, t.id, authed(req), actorOf(req));
  });
  app.post(`${base}/retire`, async (req) => {
    const t = target(req);
    return retireDocument(t.module, t.id, (req.body || {}) as any, authed(req), actorOf(req));
  });
  app.post(`${base}/confirm`, async (req) => {
    const t = target(req);
    return confirmUnchanged(t.module, t.id, (req.body || {}) as any, authed(req), actorOf(req));
  });
  /** The full text of one published version, as it was approved. */
  app.get(`${base}/versions/:vid`, async (req) => {
    const t = target(req);
    const v = getPublished(t.id, (req.params as any).vid);
    return {
      id: v.id,
      version: v.version,
      title: v.title,
      summary: v.summary,
      content: v.content,
      data: parse(v.data, {}),
      state: v.state,
      major: !!v.major,
      change_note: v.change_note,
      approved_by: v.approved_by,
      created_at: v.created_at,
      effective_from: v.effective_from,
      source: parse(v.source, {}),
      attachment_id: v.attachment_id,
    };
  });
}
