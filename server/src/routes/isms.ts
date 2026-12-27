import { applyProposal, chat, discardProposal } from '../services/assistant.js';
import { currentVersion } from '../services/documents.js';
import type { FastifyRequest } from 'fastify';
import { Type } from 'typebox';
import fs from 'node:fs';
import path from 'node:path';
import { buildEvidencePackage } from '../services/evidencePackage.js';
import { actorOf, authed, can, forbidden, need, type AuthUser } from '../http.js';
import { one } from '../db.js';
import { getSettings } from '../services/settings.js';
import { readable } from './records.js';
import { recordContext } from './integrations.js';
import { createRegister, customView, deleteRegister, updateRegister } from '../services/customize.js';
import { assuranceSummary, evidenceOf, recordEvidenceWith } from '../services/assurance.js';
import { evidenceReuse } from '../services/evidenceReuse.js';
import {
  applySuggestions,
  assessRequirement,
  createFramework,
  deleteFramework,
  frameworkCsv,
  getFramework,
  listFrameworks,
  requirementIndex,
  requirementsOfControl,
  setControlRequirements,
  setRequirementControls,
  takeSnapshot,
  updateFramework,
  carryOver,
  compareFrameworks,
} from '../services/frameworks.js';
import {
  campaignCsv,
  campaignDetail,
  closeCampaign,
  createCampaign,
  extendCampaign,
  getVersion,
  listCampaigns,
  mine,
  mineConfirm,
  mineView,
  publicConfirm,
  publicView,
  remind,
  removeRecipient,
  versionsOf,
} from '../services/acknowledgements.js';
import {
  addValue,
  cleanDefinition,
  createKpi,
  deleteKpi,
  deleteValue,
  evaluate,
  FREQUENCIES,
  getKpi,
  listKpis,
  runKpi,
  sourceInfo,
  topdeskTemplateList,
  updateKpi,
} from '../services/kpis.js';
import { checkAll, checkRecord } from '../services/checks.js';
import { review } from '../services/knowledge.js';
import { audit } from '../services/audit.js';
import {
  Emptyable,
  Id,
  Ids,
  IsoDate,
  Loose,
  Nullable,
  Reference,
  Text,
  TokenParams,
  audience,
  created,
  everybody,
  type App,
} from '../schemas.js';

const localeOf = (user: AuthUser): 'en' | 'de' =>
  user.locale === 'de' || user.locale === 'en' ? user.locale : getSettings().general.locale;
const meta = (req: FastifyRequest) => ({ ip: req.ip, userAgent: String(req.headers['user-agent'] || '') });
const csv = (reply: { header: (name: string, value: string) => unknown }, name: string, body: string) => {
  reply.header('content-type', 'text/csv; charset=utf-8');
  reply.header('content-disposition', `attachment; filename="${name}.csv"`);
  return body;
};

// What the routes below take. Where a service behind a route checks a value in words of its own (a name that is
// missing, a status that is still in use, a formula that cannot be read), the schema says the kind of the value
// alone, and the service goes on saying what is wrong with it.

/** The id of something in an address, with what it is the id of. */
const IdOf = (description: string) => Type.String({ minLength: 1, maxLength: 100, description });
/** True or false, where a request may leave it out or send null. */
const Flag = (description: string) => Type.Optional(Nullable(Type.Boolean(), description));

// ----- registers and fields -----

const InBoth = Type.Object({
  en: Loose('English. Left out: the German text'),
  de: Loose('German. Left out: the English text'),
});
/** A name or a text in both languages: one text that stands for both, or one for each. At most 200 characters. */
const Label = (description: string) => Type.Union([Type.String(), InBoth], { description });
const LabelOrNone = (description: string) =>
  Type.Optional(Type.Union([Type.String(), InBoth, Type.Null()], { description }));

const option = {
  label: Label('What it is called'),
  value: Loose('What records store. Of one that exists: its value, which it then keeps. Left out: made from the label'),
  color: Loose('One of the colors of GET /api/admin/registers'),
};
/** Something to pick in a select field: its label alone, or an object. */
const Choice = Type.Union([Type.String(), Type.Object(option)]);
/** A status of a register, the same way. */
const Status = Type.Union([
  Type.String(),
  Type.Object({ ...option, closed: Flag('True: a record in this status counts as closed') }),
]);

const FieldDefinition = Type.Object({
  key: Loose(
    'Of a field that exists: its key, so that it keeps what records hold in it. Left out: a new field, with a key made from its label',
  ),
  label: Label('What the field is called'),
  type: Type.String({
    description: 'One of the fieldTypes of GET /api/admin/registers. The type of a field that exists cannot be changed',
  }),
  options: Type.Optional(Nullable(Type.Array(Choice), 'For a select: what can be picked, 1 to 60 options')),
  required: Flag('True: a record cannot be saved without it'),
  list: Flag('True: a column in the list of records'),
  help: LabelOrNone('A hint shown with the field'),
  section: LabelOrNone('The heading the field stands under'),
});

const register = {
  description: LabelOrNone('What the register is for'),
  icon: Loose('One of the icons of GET /api/admin/registers. Anything else: folder'),
  area: Loose('Section of the navigation, see areas in /api/meta. Anything else: more'),
  group: Loose('Before 0.35: register, assurance or work. Read where area names no section'),
};
const statuses = (description: string) => Type.Optional(Type.Array(Status, { description }));
const NewRegister = Type.Object({
  labelPlural: Label('Name of the register, such as Suppliers'),
  label: Label('Name of one record, such as Supplier'),
  prefix: Type.String({ description: 'Two to five letters that references start with, such as SUP' }),
  key: Loose(
    'Lower-case letters, digits and underscores, starting with a letter, at most 30 characters. Left out: made from the name of the register',
  ),
  ...register,
  statuses: statuses(
    'The statuses a record can have, at most 60. Left out or empty: Open and Closed. One at least must not count as closed',
  ),
  fields: Type.Optional(Nullable(Type.Array(FieldDefinition), 'Additional fields, at most 80')),
  roles: Type.Optional(
    Nullable(
      Type.Object({
        full: Type.Optional(Nullable(Type.Array(Id), 'Roles, by id, that may do everything in the register')),
        read: Type.Optional(Nullable(Type.Array(Id), 'Roles, by id, that may read it')),
      }),
      'Roles that are given permissions on the new register',
    ),
  ),
});
const RegisterChange = Type.Object({
  labelPlural: Type.Optional(Label('Name of the register')),
  label: Type.Optional(Label('Name of one record')),
  ...register,
  statuses: statuses(
    'All statuses of the register, in order. One that records still have cannot be left out. Empty: Open and Closed',
  ),
  fields: Type.Optional(
    Type.Array(FieldDefinition, {
      description:
        'All additional fields of the register, in order, at most 80. One that is left out is removed. Of a built-in register this is all that can be changed',
    }),
  ),
});
const KeyParams = Type.Object({ key: IdOf('The key of the register, such as risks') });

// ----- control testing and evidence -----

const ControlParams = Type.Object({ id: IdOf('The id of the control, or its reference such as CTL-0001') });
const TestResult = Type.Object({
  result: Type.String({ description: 'pass, partial or fail' }),
  method: Loose('test, inspection, sample, report, interview or automated. Left out: test'),
  collected_on: Type.Optional(
    Emptyable(IsoDate, 'Default: the day the referenced document was last changed, otherwise today. Not in the future'),
  ),
  valid_until: Type.Optional(
    Emptyable(IsoDate, 'Default: the day of the test plus the interval the control is tested at, or a year'),
  ),
  title: Loose('Default: the control and the day of the test'),
  description: Loose('What was done and found'),
  reference: Type.Optional(
    Nullable(Reference, 'A d.3 document (or TOPdesk object) that proves the test, referenced on the new evidence'),
  ),
});
const CoveredRequirements = Type.Object({
  requirements: Ids('The requirements the control covers, by id. They replace the ones it covered before'),
});

// ----- frameworks -----

const FrameworkParams = Type.Object({ id: IdOf('The id of the framework, or its key such as iso27001') });
const RequirementParams = Type.Object({
  id: IdOf('The id of the framework, or its key such as iso27001'),
  rid: IdOf('The id of the requirement, or its code such as A.5.1'),
});
const Editions = Type.Object({
  id: IdOf('The newer edition: the id of the framework, or its key'),
  other: IdOf('The older edition, the same way'),
});
const Level = Type.Union([Type.String(), Type.Object({ en: Type.String(), de: Loose('Left out: the English text') })]);
const NewFramework = Type.Object({
  name: Type.String({ description: 'At most 120 characters' }),
  version: Loose('At most 80 characters'),
  description: Loose('At most 1000 characters'),
  scale: Type.Optional(
    Nullable(
      Type.Array(Level),
      'The levels a requirement is rated at, from the lowest to the highest: 2 to 10, each as text or in both languages. Left out, or fewer or more: not met, partly met, largely met, fully met',
    ),
  ),
  requirements: Type.Array(
    Type.Object({
      code: Type.String({ description: 'At most 40 characters, once in the framework' }),
      title: Type.String({ description: 'At most 500 characters' }),
      group: Loose('The chapter it stands under, at most 80 characters'),
    }),
    { description: '1 to 1000 requirements' },
  ),
});
const FrameworkChange = Type.Object({
  defaultTarget: Type.Optional(
    Nullable(
      Type.Number(),
      'What requirements without a target of their own aim at: from 0 to the highest level. Null: nothing',
    ),
  ),
  name: Loose('Of an own framework: at most 120 characters'),
  version: Loose('Of an own framework: at most 80 characters'),
});
const Rating = Type.Object({
  maturity: Type.Optional(Nullable(Type.Number(), 'A level of the scale of the framework. Null: not rated')),
  target: Type.Optional(
    Nullable(Type.Number(), 'From 0 to the highest level. Null: the default target of the framework'),
  ),
  applicable: Type.Optional(Type.Boolean({ description: 'False: the requirement does not apply and is not counted' })),
  note: Loose('At most 5000 characters'),
});
const CoveringControls = Type.Object({
  controls: Ids('The controls that cover the requirement, by id. They replace the ones that covered it before'),
});
const OlderEdition = Type.Object({ from: Text(100, 'The older edition: the id of the framework, or its key') });
const Snapshot = Type.Object({ label: Loose('What the snapshot is listed under, at most 120 characters') });

// ----- policy versions and acknowledgements -----

const PolicyParams = Type.Object({ id: IdOf('The id of the policy, or its reference such as POL-0001') });
const VersionParams = Type.Object({ ...PolicyParams.properties, vid: IdOf('The id of the version') });
const CampaignParams = Type.Object({ id: IdOf('The id of the campaign') });
const RequestParams = Type.Object({ rid: IdOf('The id of the request, as GET /api/acknowledgements/mine lists it') });
const RecipientParams = Type.Object({ ...CampaignParams.properties, rid: IdOf('The id of the recipient') });

const NewCampaign = Type.Object({
  policyId: IdOf('The policy to confirm: its id, or its reference. The version in force is what people confirm'),
  ...audience,
  dueDate: Type.Optional(Emptyable(IsoDate, 'The day to confirm by. Left out, null or empty: none')),
  reminderDays: Type.Optional(
    Type.Integer({
      description: 'After how many days somebody who has not confirmed is reminded: 0 to 90. 0: never. Left out: 7',
    }),
  ),
  followGroups: Type.Optional(
    Type.Boolean({ description: 'False: somebody who joins a group later is not asked. Left out: true' }),
  ),
  message: Loose('A note that goes out with the request, at most 3000 characters'),
});
const MoreRecipients = Type.Object(audience);
const Reminder = Type.Object({
  recipientId: Type.Optional(
    Emptyable(Id, 'One recipient who has not confirmed. Left out, null or empty: everybody who has not'),
  ),
});

// Name and tick are asked for in the words of the page, so they are plain here.
const tick = Type.Boolean({ description: 'Must be true: the person says they read and understood the document' });
/** Through a personal link. */
const Confirmation = Type.Object({
  name: Type.String({ description: 'Full name of the person who confirms' }),
  confirm: tick,
});
/** Signed in: the name is the one of the account. */
const OwnConfirmation = Type.Object({ confirm: tick });

// ----- KPIs -----

const KpiParams = Type.Object({ id: IdOf('The id of the KPI') });
const ValueParams = Type.Object({ ...KpiParams.properties, vid: IdOf('The id of the value') });
/**
 * How a KPI comes to its value. What a measure holds depends on its source, and `cleanDefinition` checks it and
 * says what is wrong in its own words, so a measure is taken here as it comes.
 */
const Definition = Type.Object({
  type: Type.Optional(
    Type.String({ description: 'computed, or manual for a KPI recorded by hand. Anything else counts as manual' }),
  ),
  measures: Type.Optional(
    Type.Array(Type.Record(Type.String(), Type.Unknown()), {
      description:
        'For computed: 1 to 8 measures. Each has a name (left out: a, b, and so on), a source, an aggregate (left out: count), a filter, and what its source asks for. GET /api/kpis/sources lists the sources and their fields',
    }),
  ),
  formula: Loose('For computed: how the measures make the value, such as 100 * a / b. Left out: the first measure'),
});
/** A number, which the page may also send as it was typed. */
const Amount = (description: string) =>
  Type.Optional(Type.Union([Type.Number(), Type.String(), Type.Null()], { description }));
const kpi = {
  description: Loose('At most 2000 characters'),
  unit: Loose('Such as % or days, at most 20 characters'),
  decimals: Type.Optional(Type.Integer({ description: 'How many decimals are shown: 0 to 4' })),
  direction: Type.Optional(
    Type.Union([Type.Literal('up'), Type.Literal('down')], { description: 'up: more is better. down: less is better' }),
  ),
  target: Amount('The value to reach: a number, also as text. Null or empty: none'),
  warn: Amount('The value from which the KPI counts as at risk, the same way'),
  frequency: Type.Optional(
    Type.Union(
      Object.keys(FREQUENCIES).map((f) => Type.Literal(f)),
      { description: 'How often a computed KPI is computed. One recorded by hand is always manual' },
    ),
  ),
  definition: Type.Optional(Nullable(Definition, 'Left out or null for a new KPI: recorded by hand')),
  owner_id: Type.Optional(Emptyable(Id, 'The user who answers for it. Null or empty: nobody')),
  pinned: Type.Optional(Type.Boolean({ description: 'True: shown on the dashboard' })),
  enabled: Type.Optional(Type.Boolean({ description: 'False: no longer computed' })),
};
const NewKpi = Type.Object({ name: Type.String({ description: 'At most 160 characters' }), ...kpi });
const KpiChange = Type.Object({ name: Type.Optional(Type.String({ description: 'At most 160 characters' })), ...kpi });
const DefinitionToTry = Type.Object({ definition: Definition });
const NewValue = Type.Object({
  // The page sends null for what it could not read as a number, and `addValue` says so in its words.
  value: Type.Union([Type.Number(), Type.String(), Type.Null()], {
    description: 'A number, also as text such as "5.5"',
  }),
  // `addValue` reads a day and a time in more spellings than a format names, and says in its words what is none.
  date: Loose(
    'The day the value is of (YYYY-MM-DD), or the day and time (2026-02-04T08:00:00Z). Not in the future. Left out, null or empty: now',
  ),
  note: Loose('At most 500 characters'),
});

// ----- gaps and AI -----

const RecordParams = Type.Object({
  module: IdOf('The key of the register, such as risks'),
  id: IdOf('The id of the record, or its reference such as RSK-0001'),
});
const RecordToReview = Type.Object({
  module: Text(100, 'The key of the register, such as risks'),
  id: IdOf('The id of the record, or its reference'),
});
const Question = Type.Object({
  question: Type.String({ description: 'At most 2000 characters, with allowChanges 4000' }),
  allowChanges: Type.Optional(
    Type.Boolean({ description: 'True: the answer may carry proposals for changes, which nothing applies by itself' }),
  ),
  history: Type.Optional(
    Nullable(
      Type.Array(Type.Object({ role: Loose('user or assistant'), text: Loose() })),
      'What was said before, the oldest first. The last 8 turns are read, and one that is neither of the two roles is left out',
    ),
  ),
});
const Proposal = Type.Object({ id: IdOf('The id of the proposal, as /api/ai/ask answered it') });

export function registerIsmsRoutes(app: App): void {
  // ----- registers and fields -----
  const allRegisters = { summary: 'Registers with their additional fields' };
  app.get('/api/admin/registers', { schema: allRegisters }, async (req) => {
    need(req, 'admin.settings');
    return customView();
  });
  const addRegister = { summary: 'Create a register', body: NewRegister, answers: created() };
  app.post('/api/admin/registers', { schema: addRegister }, async (req, reply) => {
    need(req, 'admin.settings');
    reply.code(201);
    return createRegister(req.body, actorOf(req));
  });
  const changeRegister = {
    summary: 'Change a register or the additional fields of a built-in one',
    params: KeyParams,
    body: RegisterChange,
  };
  app.patch('/api/admin/registers/:key', { schema: changeRegister }, async (req) => {
    need(req, 'admin.settings');
    return updateRegister(req.params.key, req.body, actorOf(req));
  });
  const removeRegister = { summary: 'Delete an own register that holds no records', params: KeyParams };
  app.delete('/api/admin/registers/:key', { schema: removeRegister }, async (req) => {
    need(req, 'admin.settings');
    deleteRegister(req.params.key, actorOf(req));
    return { ok: true };
  });

  // ----- control testing and evidence -----
  const assurance = { summary: 'How many controls are proven, tests that are due and evidence that expires' };
  app.get('/api/assurance', { schema: assurance }, async (req) => {
    need(req, 'controls.read');
    return assuranceSummary();
  });

  const evidenceOfControl = { summary: 'Evidence and mapped requirements of a control', params: ControlParams };
  app.get('/api/controls/:id/evidence', { schema: evidenceOfControl }, async (req) => {
    const user = authed(req);
    const control = readable(req, req.params.id, 'controls');
    return {
      evidence: can(user, 'evidence.read') ? evidenceOf(control.id) : [],
      requirements:
        can(user, 'frameworks.read') || can(user, 'frameworks.manage') ? requirementsOfControl(control.id) : [],
      can: { record: can(user, 'evidence.create'), map: can(user, 'frameworks.manage') },
    };
  });

  const recordTest = {
    summary: 'Record the result of a control test as evidence',
    params: ControlParams,
    body: TestResult,
    answers: created('The evidence, as a record'),
  };
  app.post('/api/controls/:id/evidence', { schema: recordTest }, async (req, reply) => {
    need(req, 'evidence.create');
    const control = readable(req, req.params.id, 'controls');
    reply.code(201);
    return recordEvidenceWith(control.id, req.body, actorOf(req));
  });

  // What each piece of evidence proves: its controls and, through them, the requirements of every framework.
  const allReuse = {
    summary:
      'Every piece of evidence with the controls it proves and the requirements it serves per framework, the most reused first',
  };
  app.get('/api/evidence/reuse', { schema: allReuse }, async (req) => {
    need(req, 'evidence.read');
    return evidenceReuse(authed(req));
  });
  const oneReuse = {
    summary: 'The controls one piece of evidence proves and the requirements it serves per framework',
    params: Type.Object({ id: IdOf('The id of the evidence, or its reference such as EVD-0001') }),
  };
  app.get('/api/evidence/:id/reuse', { schema: oneReuse }, async (req) => {
    need(req, 'evidence.read');
    const rec = readable(req, req.params.id, 'evidence');
    return evidenceReuse(authed(req), rec.id).items[0] ?? null;
  });

  const mapControl = {
    summary: 'Set the requirements a control covers',
    params: ControlParams,
    body: CoveredRequirements,
  };
  app.put('/api/controls/:id/requirements', { schema: mapControl }, async (req) => {
    need(req, 'frameworks.manage');
    const control = readable(req, req.params.id, 'controls');
    return setControlRequirements(control.id, req.body.requirements, actorOf(req));
  });

  // ----- frameworks -----
  const fwRead = (req: FastifyRequest) => need(req, 'frameworks.read', 'frameworks.manage');
  const allFrameworks = { summary: 'Frameworks with maturity and coverage figures' };
  app.get('/api/frameworks', { schema: allFrameworks }, async (req) => {
    fwRead(req);
    return listFrameworks();
  });
  const allRequirements = { summary: 'Every requirement of every framework, for pickers' };
  app.get('/api/frameworks/requirements', { schema: allRequirements }, async (req) => {
    fwRead(req);
    return requirementIndex();
  });
  const oneFramework = {
    summary: 'A framework with its requirements, ratings, mapped controls and snapshots',
    params: FrameworkParams,
  };
  app.get('/api/frameworks/:id', { schema: oneFramework }, async (req) => {
    fwRead(req);
    return getFramework(req.params.id);
  });
  const exportFramework = {
    summary: 'Export the assessment as CSV',
    params: FrameworkParams,
    produces: ['text/csv'],
  };
  app.get('/api/frameworks/:id/export.csv', { schema: exportFramework }, async (req, reply) => {
    const user = fwRead(req);
    const f = getFramework(req.params.id);
    return csv(reply, f.key, frameworkCsv(f.id, localeOf(user)));
  });
  // One archive for the auditor: the framework, its controls, their evidence and every attached file.
  const evidencePackage = {
    config: { rateLimit: { max: 6, timeWindow: '1 minute' } },
    schema: {
      summary: 'The framework with its controls, their evidence and all attached files as one ZIP for an audit',
      params: FrameworkParams,
      answers: { 200: 'ZIP archive' },
    },
  };
  app.get('/api/frameworks/:id/evidence-package.zip', evidencePackage, async (req, reply) => {
    const user = fwRead(req);
    need(req, 'controls.read');
    need(req, 'evidence.read');
    const { file, name } = buildEvidencePackage(req.params.id, user, localeOf(user), actorOf(req));
    const stream = fs.createReadStream(file);
    // The archive is a temporary file: it goes once it has been sent, or when the download is aborted.
    stream.on('close', () => fs.rm(path.dirname(file), { recursive: true, force: true }, () => {}));
    return reply
      .header('content-type', 'application/zip')
      .header('content-length', fs.statSync(file).size)
      .header('content-disposition', `attachment; filename="${name}"`)
      .send(stream);
  });
  // Two editions side by side, and taking ratings and mappings over from the older one.
  const compareEditions = {
    summary:
      'Compare a framework with another edition by requirement code: added, removed, changed, and what could be taken over',
    params: Editions,
  };
  app.get('/api/frameworks/:id/compare/:other', { schema: compareEditions }, async (req) => {
    fwRead(req);
    return compareFrameworks(req.params.id, req.params.other);
  });
  const takeOver = {
    summary:
      'Take ratings and mapped controls over from another edition for requirements with the same code (permission frameworks.manage)',
    params: FrameworkParams,
    body: OlderEdition,
  };
  app.post('/api/frameworks/:id/carry-over', { schema: takeOver }, async (req) => {
    need(req, 'frameworks.manage');
    return carryOver(req.params.id, req.body.from, actorOf(req));
  });
  const addFramework = { summary: 'Create an own framework', body: NewFramework, answers: created() };
  app.post('/api/frameworks', { schema: addFramework }, async (req, reply) => {
    need(req, 'frameworks.manage');
    reply.code(201);
    return createFramework(req.body, actorOf(req));
  });
  const changeFramework = {
    summary: 'Set the default target of a framework, or rename an own one',
    params: FrameworkParams,
    body: FrameworkChange,
  };
  app.patch('/api/frameworks/:id', { schema: changeFramework }, async (req) => {
    need(req, 'frameworks.manage');
    return updateFramework(req.params.id, req.body, actorOf(req));
  });
  const removeFramework = { summary: 'Delete an own framework', params: FrameworkParams };
  app.delete('/api/frameworks/:id', { schema: removeFramework }, async (req) => {
    need(req, 'frameworks.manage');
    deleteFramework(req.params.id, actorOf(req));
    return { ok: true };
  });
  const rateRequirement = { summary: 'Rate a requirement', params: RequirementParams, body: Rating };
  app.put('/api/frameworks/:id/requirements/:rid', { schema: rateRequirement }, async (req) => {
    need(req, 'frameworks.manage');
    const { id, rid } = req.params;
    return assessRequirement(id, rid, req.body, actorOf(req));
  });
  const mapRequirement = {
    summary: 'Set the controls that cover a requirement',
    params: RequirementParams,
    body: CoveringControls,
  };
  app.put('/api/frameworks/:id/requirements/:rid/controls', { schema: mapRequirement }, async (req) => {
    need(req, 'frameworks.manage');
    const { id, rid } = req.params;
    return setRequirementControls(id, rid, req.body.controls, actorOf(req));
  });
  const applySuggested = {
    summary: 'Map the suggested Annex A controls to the requirements',
    params: FrameworkParams,
  };
  app.post('/api/frameworks/:id/apply-suggestions', { schema: applySuggested }, async (req) => {
    need(req, 'frameworks.manage');
    return applySuggestions(req.params.id, actorOf(req));
  });
  const freeze = {
    summary: 'Freeze the current ratings',
    params: FrameworkParams,
    body: Snapshot,
    answers: created('The framework, with the new snapshot'),
  };
  app.post('/api/frameworks/:id/snapshots', { schema: freeze }, async (req, reply) => {
    need(req, 'frameworks.manage');
    reply.code(201);
    return takeSnapshot(req.params.id, req.body.label, actorOf(req));
  });

  // ----- policy versions and acknowledgements -----
  const ackRead = (req: FastifyRequest) => need(req, 'acknowledgements.read', 'acknowledgements.manage');
  const policyVersions = {
    summary: 'Approved versions of a policy and its acknowledgement campaigns',
    params: PolicyParams,
  };
  app.get('/api/policies/:id/versions', { schema: policyVersions }, async (req) => {
    const user = authed(req);
    const policy = readable(req, req.params.id, 'policies');
    const sees = can(user, 'acknowledgements.read') || can(user, 'acknowledgements.manage');
    return {
      versions: versionsOf(policy.id),
      campaigns: sees ? listCampaigns(policy.id) : [],
      can: {
        request: can(user, 'acknowledgements.manage') && policy.status !== 'retired' && !!currentVersion(policy.id),
      },
    };
  });
  const policyVersion = { summary: 'One approved version of a policy with its text', params: VersionParams };
  app.get('/api/policies/:id/versions/:vid', { schema: policyVersion }, async (req) => {
    const policy = readable(req, req.params.id, 'policies');
    return getVersion(policy.id, req.params.vid);
  });

  const allCampaigns = { summary: 'Acknowledgement campaigns' };
  app.get('/api/acknowledgements', { schema: allCampaigns }, async (req) => {
    ackRead(req);
    return listCampaigns();
  });
  const ownRequests = { summary: 'What the current user has to confirm' };
  app.get('/api/acknowledgements/mine', { schema: ownRequests }, async (req) => mine(authed(req)));
  const ownRequest = { summary: 'The policy text the current user is asked to confirm', params: RequestParams };
  app.get('/api/acknowledgements/mine/:rid', { schema: ownRequest }, async (req) =>
    mineView(req.params.rid, authed(req)),
  );
  const confirmOwn = { summary: 'Confirm as the signed-in user', params: RequestParams, body: OwnConfirmation };
  app.post('/api/acknowledgements/mine/:rid/confirm', { schema: confirmOwn }, async (req) =>
    mineConfirm(req.params.rid, authed(req), req.body, meta(req)),
  );
  const addCampaign = {
    summary: 'Ask people to acknowledge an approved policy',
    body: NewCampaign,
    answers: created('The campaign, with its recipients'),
  };
  app.post('/api/acknowledgements', { schema: addCampaign }, async (req, reply) => {
    need(req, 'acknowledgements.manage');
    readable(req, req.body.policyId, 'policies');
    reply.code(201);
    return createCampaign(req.body, actorOf(req));
  });
  const oneCampaign = {
    summary: 'A campaign with its recipients and a check of every seal',
    params: CampaignParams,
  };
  app.get('/api/acknowledgements/:id', { schema: oneCampaign }, async (req) => {
    ackRead(req);
    return campaignDetail(req.params.id);
  });
  const exportCampaign = {
    summary: 'Export the recipients with their confirmations',
    params: CampaignParams,
    produces: ['text/csv'],
  };
  app.get('/api/acknowledgements/:id/export.csv', { schema: exportCampaign }, async (req, reply) => {
    ackRead(req);
    return csv(reply, 'acknowledgements', campaignCsv(req.params.id));
  });
  const endCampaign = { summary: 'Close a campaign', params: CampaignParams };
  app.post('/api/acknowledgements/:id/close', { schema: endCampaign }, async (req) => {
    need(req, 'acknowledgements.manage');
    return closeCampaign(req.params.id, actorOf(req));
  });
  const remindPending = {
    summary: 'Remind everyone who has not confirmed, or one recipient',
    params: CampaignParams,
    body: Reminder,
  };
  app.post('/api/acknowledgements/:id/remind', { schema: remindPending }, async (req) => {
    need(req, 'acknowledgements.manage');
    return remind(req.params.id, req.body.recipientId || null, actorOf(req));
  });
  const addRecipients = {
    summary: 'Add recipients to a running campaign',
    params: CampaignParams,
    body: MoreRecipients,
  };
  app.post('/api/acknowledgements/:id/recipients', { schema: addRecipients }, async (req) => {
    need(req, 'acknowledgements.manage');
    return extendCampaign(req.params.id, req.body, actorOf(req));
  });
  const dropRecipient = {
    summary: 'Take a recipient who has not confirmed out of a campaign',
    params: RecipientParams,
  };
  app.delete('/api/acknowledgements/:id/recipients/:rid', { schema: dropRecipient }, async (req) => {
    need(req, 'acknowledgements.manage');
    const { id, rid } = req.params;
    return removeRecipient(id, rid, actorOf(req));
  });

  // The personal link works without signing in. It is rate limited, and the link itself is the secret.
  const limit = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };
  const link = { security: everybody, params: TokenParams };
  const policy = { ...limit, schema: { summary: 'A policy as an external recipient sees it', ...link } };
  app.get('/api/public/acknowledgements/:token', policy, async (req) => publicView(req.params.token));
  const confirm = {
    ...limit,
    schema: { summary: 'Confirm a policy through the personal link', ...link, body: Confirmation },
  };
  app.post('/api/public/acknowledgements/:token/confirm', confirm, async (req) =>
    publicConfirm(req.params.token, req.body, meta(req)),
  );

  // ----- KPIs -----
  const kpiRead = (req: FastifyRequest) => need(req, 'kpis.read', 'kpis.manage');
  const allKpis = { summary: 'KPIs with latest value, status and trend' };
  app.get('/api/kpis', { schema: allKpis }, async (req) => {
    kpiRead(req);
    return listKpis();
  });
  const kpiSources = { summary: 'Sources and fields a computed KPI can use' };
  app.get('/api/kpis/sources', { schema: kpiSources }, async (req) => {
    need(req, 'kpis.manage');
    return sourceInfo();
  });
  const topdeskTemplates = { summary: 'Ready-made TOPdesk measures' };
  app.get('/api/kpis/sources/topdesk-templates', { schema: topdeskTemplates }, async (req) => {
    need(req, 'kpis.manage');
    return topdeskTemplateList();
  });
  const computing = { rateLimit: { max: 20, timeWindow: '1 minute' } };
  const tryDefinition = {
    config: computing,
    schema: {
      summary: 'Try a definition without saving: returns the value, the measures and sample items',
      body: DefinitionToTry,
    },
  };
  app.post('/api/kpis/test', tryDefinition, async (req) => {
    need(req, 'kpis.manage');
    const result = await evaluate(cleanDefinition(req.body.definition));
    audit({
      actor: actorOf(req),
      action: 'kpi.tested',
      entityType: 'kpi',
      summary: `Definition tested: ${result.value}`,
    });
    return result;
  });
  const addKpi = { summary: 'Create a KPI', body: NewKpi, answers: created() };
  app.post('/api/kpis', { schema: addKpi }, async (req, reply) => {
    need(req, 'kpis.manage');
    reply.code(201);
    return createKpi(req.body, actorOf(req));
  });
  const oneKpi = { summary: 'A KPI with its values', params: KpiParams };
  app.get('/api/kpis/:id', { schema: oneKpi }, async (req) => {
    kpiRead(req);
    return getKpi(req.params.id);
  });
  const changeKpi = { summary: 'Update a KPI', params: KpiParams, body: KpiChange };
  app.put('/api/kpis/:id', { schema: changeKpi }, async (req) => {
    need(req, 'kpis.manage');
    return updateKpi(req.params.id, req.body, actorOf(req));
  });
  const removeKpi = { summary: 'Delete a KPI with its values', params: KpiParams };
  app.delete('/api/kpis/:id', { schema: removeKpi }, async (req) => {
    need(req, 'kpis.manage');
    deleteKpi(req.params.id, actorOf(req));
    return { ok: true };
  });
  const recordValue = {
    summary: 'Record a value by hand',
    params: KpiParams,
    body: NewValue,
    answers: created('The KPI, with the new value'),
  };
  app.post('/api/kpis/:id/values', { schema: recordValue }, async (req, reply) => {
    need(req, 'kpis.manage');
    reply.code(201);
    return addValue(req.params.id, req.body, actorOf(req));
  });
  const removeValue = { summary: 'Delete one recorded value', params: ValueParams };
  app.delete('/api/kpis/:id/values/:vid', { schema: removeValue }, async (req) => {
    need(req, 'kpis.manage');
    const { id, vid } = req.params;
    return deleteValue(id, vid, actorOf(req));
  });
  const computeNow = { config: computing, schema: { summary: 'Compute a KPI now', params: KpiParams } };
  app.post('/api/kpis/:id/run', computeNow, async (req) => {
    need(req, 'kpis.manage');
    return runKpi(req.params.id, actorOf(req));
  });

  // ----- gaps and AI -----
  const allGaps = { summary: 'All gaps the built-in checks find in the registers the user may read' };
  app.get('/api/checks', { schema: allGaps }, async (req) => {
    const user = authed(req);
    return checkAll((m) => can(user, `${m.key}.read`), user);
  });
  const gapsOfRecord = { summary: 'Gaps of one record', params: RecordParams };
  app.get('/api/records/:module/:id/check', { schema: gapsOfRecord }, async (req) => {
    const { module, id } = req.params;
    return checkRecord(readable(req, id, module).id);
  });

  const asking = { rateLimit: { max: 20, timeWindow: '1 minute' } };
  const reviewRecord = { config: asking, schema: { summary: 'AI review of one record', body: RecordToReview } };
  app.post('/api/ai/review', reviewRecord, async (req) => {
    const user = authed(req);
    const body = req.body;
    if (!can(user, `${body.module}.read`)) throw forbidden();
    const rec = readable(req, body.id, body.module);
    return review(recordContext(user, rec.module, '', rec, {}), checkRecord(rec.id), localeOf(user));
  });
  const askAssistant = {
    config: asking,
    schema: {
      summary:
        'Ask a question across the whole ISMS. With allowChanges the answer can carry proposals, applied one by one with /api/ai/apply',
      body: Question,
    },
  };
  app.post('/api/ai/ask', askAssistant, async (req) => chat(authed(req), req.body));
  const applyChange = { summary: 'Apply one change the assistant proposed in /api/ai/ask', body: Proposal };
  app.post('/api/ai/apply', { schema: applyChange }, async (req) => applyProposal(authed(req), req.body.id, req.ip));
  const discardChange = { summary: 'Drop a proposed change', body: Proposal };
  app.post('/api/ai/discard', { schema: discardChange }, async (req) => {
    discardProposal(authed(req), req.body.id);
    return { ok: true };
  });

  /** One call for the dashboard tiles of the newer features, each part only for people who may see it. */
  const tiles = {
    summary:
      'Dashboard tiles for assurance, frameworks, KPIs, acknowledgements and gaps, each only for people who may see it',
  };
  app.get('/api/overview', { schema: tiles }, async (req) => {
    const user = authed(req);
    const sees = (...p: string[]) => p.some((x) => can(user, x));
    const gaps = checkAll((m) => can(user, `${m.key}.read`), user);
    return {
      assurance: sees('controls.read') ? assuranceSummary() : null,
      frameworks: sees('frameworks.read', 'frameworks.manage') ? listFrameworks() : [],
      kpis: sees('kpis.read', 'kpis.manage') ? listKpis().filter((k) => k.pinned) : [],
      campaigns: sees('acknowledgements.read', 'acknowledgements.manage')
        ? listCampaigns().filter((c) => c.status === 'active')
        : [],
      gaps: { counts: gaps.counts, total: gaps.total, byModule: gaps.byModule },
      mine: mine(user).filter((m) => m.status === 'pending').length,
      // Approvals this person has to decide, alone or as a member of a group.
      approvals: one<{ n: number }>(
        `SELECT COUNT(*) AS n FROM approvals WHERE status = 'pending' AND (assignee_user_id = ? OR assignee_group_id IN (${user.groups.map(() => '?').join(',') || "''"}))`,
        user.id,
        ...user.groups,
      )!.n,
    };
  });
}
