import type { FastifyRequest } from 'fastify';
import { Type } from 'typebox';
import { parse } from '../db.js';
import { actorOf, authed, need } from '../http.js';
import { Emptyable, IdOf, IsoDate, Loose, Nullable, RecordParams, type App } from '../schemas.js';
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

// What a decision says is sealed with it, so the schema refuses what is not of its kind: a note that is a number is
// not dropped without a word, and "no" is not read as yes. What a version number, a day and a reason must be to be
// taken, the service goes on saying in its own words.

const VersionParams = Type.Object({ ...RecordParams.properties, vid: IdOf('The id of the published version') });

const Submission = Type.Object({
  note: Loose('A few words for the reviewers, shown with their review. Cut after 3000 characters'),
});
const Approval = Type.Object({
  version: Loose(
    'The number of the new version, at most 40 characters and never published before. Left out or null: the number the draft carries',
  ),
  changeNote: Loose('What changed against the version before. Cut after 4000 characters'),
  major: Type.Optional(
    Nullable(Type.Boolean(), 'A major version asks for a new acknowledgement. Left out or null: true'),
  ),
  effectiveFrom: Type.Optional(
    Emptyable(IsoDate, 'The day the version is in force from, today at the latest. Left out, null or empty: today'),
  ),
  override: Loose(
    'Why the document is approved although d.3 has another version or state, or the file cannot be copied from d.3: at least 10 characters, cut after 2000',
  ),
});
const Revision = Type.Object({
  fromSource: Type.Optional(
    Nullable(
      Type.Boolean(),
      'Take the version number from the d.3 source document, which is read again for it. Left out, null or false: the next minor number',
    ),
  ),
});
const Retirement = Type.Object({
  reason: Type.String({ description: 'Why the document is retired, at least 5 characters. Cut after 2000' }),
});
const Confirmation = Type.Object({
  nextReview: Type.Optional(
    Emptyable(IsoDate, 'The day of the next review, after today. Left out, null or empty: in a year'),
  ),
  note: Loose('A few words that are sealed with the confirmation. Cut after 2000 characters'),
});

/** Document control: the lifecycle of a controlled document and its published versions. */
export function registerDocumentRoutes(app: App): void {
  const base = '/api/records/:module/:id/document';
  /** The document a request is about, for somebody who may read it: by its id or its reference. */
  const target = (req: FastifyRequest, { module, id }: { module: string; id: string }) => {
    need(req, `${module}.read`);
    return { module, id: readable(req, id, module).id };
  };
  const state = { 200: 'The document control of the document, as it is now' };

  const control = {
    summary:
      'Document control of a controlled document (policies): status, version in force, published versions with seal check, reviews, decisions, d.3 source and what the current user may do',
    params: RecordParams,
  };
  app.get(base, { schema: control }, async (req) => {
    const t = target(req, req.params);
    return documentState(t.module, t.id, authed(req));
  });
  const submit = {
    summary: 'Submit a draft for review. The reviewers set for its type each get a review in My work',
    description:
      'Needs the permission to change records of the register. A draft that is the same as the version in force is not taken: change it first, or discard the revision.',
    params: RecordParams,
    body: Submission,
    answers: state,
  };
  app.post(`${base}/submit`, { schema: submit }, async (req) => {
    const t = target(req, req.params);
    return submitForReview(t.module, t.id, req.body, authed(req), actorOf(req));
  });
  const withdraw = {
    summary: 'Take a document in review back to draft',
    description: 'Open reviews are cancelled, and approvals already given for this version no longer count.',
    params: RecordParams,
    answers: state,
  };
  app.post(`${base}/withdraw`, { schema: withdraw }, async (req) => {
    const t = target(req, req.params);
    need(req, `${t.module}.update`);
    return backToDraft(t.module, t.id, authed(req), actorOf(req));
  });
  const approve = {
    summary:
      'Approve a document in review and publish it as the version in force (permission <register>.approve; not the last author unless the settings allow it). With a d.3 source document, d.3 is read again first',
    description:
      'The decision is sealed with the version number, the note and the day. Where every approver set for the type must approve, the first sets these three and the others confirm them: the version is published with the last approval.',
    params: RecordParams,
    body: Approval,
    answers: {
      200: 'The document control as it is now, with `published` (the id of the new version, or null while approvals are missing) and `offerCampaign` (for a major version, the audience of the last acknowledgement campaign to offer again, or null)',
    },
  };
  app.post(`${base}/approve`, { schema: approve }, async (req) => {
    const t = target(req, req.params);
    return approveDocument(t.module, t.id, req.body, authed(req), actorOf(req));
  });
  const revise = {
    summary: 'Start a revision of an approved document. The version in force stays in force until the next approval',
    params: RecordParams,
    body: Revision,
    answers: state,
  };
  app.post(`${base}/revise`, { schema: revise }, async (req) => {
    const t = target(req, req.params);
    return startRevision(t.module, t.id, req.body, authed(req), actorOf(req));
  });
  const discard = {
    summary: 'Discard a revision: the draft becomes the version in force again',
    params: RecordParams,
    answers: state,
  };
  app.post(`${base}/discard`, { schema: discard }, async (req) => {
    const t = target(req, req.params);
    return discardRevision(t.module, t.id, authed(req), actorOf(req));
  });
  const retire = {
    summary: 'Retire an approved document: its version is withdrawn and running acknowledgement campaigns are closed',
    description: 'Needs the permission to approve. The decision is sealed with the reason.',
    params: RecordParams,
    body: Retirement,
    answers: state,
  };
  app.post(`${base}/retire`, { schema: retire }, async (req) => {
    const t = target(req, req.params);
    return retireDocument(t.module, t.id, req.body, authed(req), actorOf(req));
  });
  const confirm = {
    summary:
      'Confirm at its review that the version in force still holds: a sealed confirmation and the next review date',
    description: 'Needs the permission to approve. No new version is made.',
    params: RecordParams,
    body: Confirmation,
    answers: state,
  };
  app.post(`${base}/confirm`, { schema: confirm }, async (req) => {
    const t = target(req, req.params);
    return confirmUnchanged(t.module, t.id, req.body, authed(req), actorOf(req));
  });
  /** The full text of one published version, as it was approved. */
  const version = { summary: 'The full text of one published version', params: VersionParams };
  app.get(`${base}/versions/:vid`, { schema: version }, async (req) => {
    const t = target(req, req.params);
    const v = getPublished(t.id, req.params.vid);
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
