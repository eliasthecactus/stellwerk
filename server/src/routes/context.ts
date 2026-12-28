import { Type } from 'typebox';
import { actorOf, authed, can, need } from '../http.js';
import { IdOf, Loose, Nullable, RecordParams, shape, type App } from '../schemas.js';
import { importStarter, obligationCoverage, STARTER_CHECKED, STARTER_OBLIGATIONS } from '../services/context.js';
import { decideException, exceptionState, exceptionsFor, renewException } from '../services/exceptions.js';
import { activityState, dpiaState, signOffDpia } from '../services/privacy.js';
import { protectionOf } from '../services/protection.js';
import { readinessOf } from '../services/continuity.js';
import { createRecord, linkRecords, linksOf } from '../services/records.js';
import { readable } from './records.js';

/** The `:id` of an address that names one record of one register, by its id or by its reference. */
const ParamsOf = (what: string, example: string) =>
  Type.Object({ id: IdOf(`The id of the ${what}, or its reference such as ${example}`) });
const ProcessParams = ParamsOf('process', 'BIA-0001');
const PlanParams = ParamsOf('continuity plan', 'BCP-0001');
const DpiaParams = ParamsOf('DPIA', 'DPI-0001');
const ActivityParams = ParamsOf('processing activity', 'PRA-0001');
const AssetParams = ParamsOf('asset', 'AST-0001');
const ExceptionParams = ParamsOf('exception', 'EXC-0001');
const ObligationParams = ParamsOf('obligation', 'OBL-0001');

/**
 * An exercise is a record of the register `bc_exercises`: `createRecord` checks its fields against the register and
 * says in its own words what a schema cannot, such as whether the owner exists.
 */
const NewExercise = Type.Object({
  title: Loose('At most 300 characters. Left out, null or empty: "Exercise of" and the reference of the plan'),
  status: Type.Optional(
    Type.Union([Type.Literal('planned'), Type.Literal('held')], {
      description: 'Whether the exercise is still to come or was held. Left out: planned',
    }),
  ),
  owner_id: Loose('A user, by id. Left out or null: the owner of the plan. Empty: nobody'),
  data: Type.Optional(
    Nullable(
      Type.Record(Type.String(), Type.Unknown()),
      'The fields of an exercise, of which `kind` is needed: see the `bc_exercises_data` schema',
    ),
  ),
});
// What a decision says is sealed with it, so a reason that is no text is refused, not left out without a word.
const SignOff = Type.Object({
  reason: Loose('A few words that are sealed with the sign-off. At most 4000 characters'),
});
const Decision = Type.Object({
  outcome: Type.Union([Type.Literal('approved'), Type.Literal('rejected')]),
  reason: Loose('Sealed with the decision. Needed to reject, with at least 5 characters. At most 4000 characters'),
});

/** Exceptions with their sealed decisions, and the context of the organisation (issues, interested parties, obligations). */
export function registerContextRoutes(app: App): void {
  // ----- business continuity -----
  const readiness = {
    summary:
      'Recovery readiness of a process: target RTO and RPO, covering plans with their designed capability, the last exercise that measured the recovery, and the verdict',
    params: ProcessParams,
  };
  app.get('/api/bia/:id/readiness', { schema: readiness }, async (req) => {
    const user = need(req, 'bia.read');
    return readinessOf(readable(req, req.params.id, 'bia').id, user);
  });
  /** The exercises of a plan, the newest first, as far as this person may see them. */
  const exercises = {
    summary: 'The exercises that test a continuity plan, the newest first',
    description: 'Somebody who may not read exercises gets an empty list.',
    params: PlanParams,
  };
  app.get('/api/bc_plans/:id/exercises', { schema: exercises }, async (req) => {
    const user = need(req, 'bc_plans.read');
    const plan = readable(req, req.params.id, 'bc_plans');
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
  const exercise = {
    summary: 'Plan or record an exercise of a continuity plan: creates it and links it with "tests"',
    description: 'Needs the permission to create exercises (`bc_exercises.create`), and to read the plan.',
    params: PlanParams,
    body: NewExercise,
    answers: { 201: { description: 'The exercise', schema: shape('Record') } },
  };
  app.post('/api/bc_plans/:id/exercises', { schema: exercise }, async (req, reply) => {
    need(req, 'bc_exercises.create');
    const plan = readable(req, req.params.id, 'bc_plans');
    const b = req.body;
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
  const dpia = {
    summary:
      'A DPIA: the processing activities and risks it covers, its sealed sign-offs, the fields changed since the last sign-off, what is missing for one, and whether the current user may sign off',
    params: DpiaParams,
  };
  app.get('/api/dpias/:id/sign-off', { schema: dpia }, async (req) => {
    const user = need(req, 'dpias.read');
    return dpiaState(readable(req, req.params.id, 'dpias').id, user);
  });
  const signOff = {
    summary:
      'Sign off a DPIA (permission dpias.sign_off): a sealed decision over its text, activities and risks. With a high residual risk and no answer of the FDPIC it goes to consultation',
    description: 'Signing off again replaces the sign-off before. A closed DPIA is set back to draft first.',
    params: DpiaParams,
    body: SignOff,
    answers: { 200: 'The sealed `decision`, and the `state` of the DPIA as GET answers it' },
  };
  app.post('/api/dpias/:id/sign-off', { schema: signOff }, async (req) => {
    const user = need(req, 'dpias.read');
    const rec = readable(req, req.params.id, 'dpias');
    return signOffDpia(rec.id, req.body, user, actorOf(req));
  });
  const activity = {
    summary:
      'Whether a processing activity needs a DPIA, by which rule, and the DPIAs linked to it with their sign-off',
    params: ActivityParams,
  };
  app.get('/api/processing_activities/:id/dpia', { schema: activity }, async (req) => {
    const user = need(req, 'processing_activities.read');
    return activityState(readable(req, req.params.id, 'processing_activities').id, user);
  });
  const protection = {
    summary: 'Protection needs of an asset per goal: the value set, the derived value and the records it comes from',
    params: AssetParams,
  };
  app.get('/api/assets/:id/protection', { schema: protection }, async (req) => {
    const user = need(req, 'assets.read');
    return protectionOf(readable(req, req.params.id, 'assets').id, user);
  });

  // ----- exceptions -----
  const approval = {
    summary: 'What an exception exempts, its sealed decisions with seal check, and whether the current user may decide',
    params: ExceptionParams,
  };
  app.get('/api/exceptions/:id/approval', { schema: approval }, async (req) =>
    exceptionState(readable(req, req.params.id, 'exceptions').id, authed(req)),
  );
  const decision = {
    summary:
      'Approve or reject a requested exception (permission exceptions.approve; not the requester or owner unless the settings allow it). Writes a sealed decision',
    description:
      'To be approved, an exception names what it deviates from (links with the relation "exempts") and ends on a day that has not passed.',
    params: ExceptionParams,
    body: Decision,
    answers: { 200: 'The sealed `decision`, and the `state` of the exception as GET …/approval answers it' },
  };
  app.post('/api/exceptions/:id/decision', { schema: decision }, async (req) => {
    const rec = readable(req, req.params.id, 'exceptions');
    return decideException(rec.id, req.body, authed(req), actorOf(req));
  });
  const renew = {
    summary: 'A new request with the same content and links, for an approved or expired exception that is still needed',
    description:
      'Needs the permission to create exceptions. The new request ends as many months from today as the settings allow at most.',
    params: ExceptionParams,
    answers: { 201: { description: 'The new request', schema: shape('Record') } },
  };
  app.post('/api/exceptions/:id/renew', { schema: renew }, async (req, reply) => {
    need(req, 'exceptions.create');
    const rec = readable(req, req.params.id, 'exceptions');
    reply.code(201);
    return renewException(rec.id, actorOf(req));
  });
  /** The exceptions that exempt a policy or control. Only for people who may read exceptions. */
  const exempting = {
    summary: 'The exceptions that exempt a policy or control, those in force first',
    params: RecordParams,
  };
  app.get('/api/records/:module/:id/exceptions', { schema: exempting }, async (req) => {
    const user = need(req, 'exceptions.read');
    const { module, id } = req.params;
    return exceptionsFor(readable(req, id, module).id, user);
  });

  // ----- obligations -----
  const coverage = {
    summary: 'For an obligation that names a framework: how far its requirements are rated and covered',
    params: ObligationParams,
    answers: { 200: 'The coverage, or null for an obligation that names no framework' },
  };
  app.get('/api/obligations/:id/coverage', { schema: coverage }, async (req) => {
    need(req, 'frameworks.read', 'frameworks.manage');
    return obligationCoverage(readable(req, req.params.id, 'obligations').id);
  });
  const starter = { summary: 'The starter list of Swiss and EU obligations, with the day it was last checked' };
  app.get('/api/obligations/starter', { schema: starter }, async (req) => {
    need(req, 'obligations.read');
    return { checked: STARTER_CHECKED, items: STARTER_OBLIGATIONS };
  });
  const addStarter = {
    summary: 'Add the obligations of the starter list that are not there yet',
    answers: { 200: 'How many were `added`, and the day the list was last `checked`' },
  };
  app.post('/api/obligations/starter', { schema: addStarter }, async (req) => {
    need(req, 'obligations.create');
    return importStarter(actorOf(req));
  });
}
