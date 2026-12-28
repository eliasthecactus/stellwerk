import { Type } from 'typebox';
import { sourceInfo } from '../services/kpis.js';
import { createSchedule, deleteSchedule, listSchedules, updateSchedule } from '../services/reportSchedules.js';
import { actorOf, can, need, type AuthUser } from '../http.js';
import { getSettings } from '../services/settings.js';
import type { ReportList, ReportTypeSummary } from '../shared.js';
import { sources, type Lang } from '../services/reportData.js';
import { IdOf, IsoDate, Emptyable, Loose, Nullable, created, type App } from '../schemas.js';
import {
  BLOCK_TYPES,
  FIELD_TYPES,
  FORMATS,
  cleanDefinition,
  cleanPeriod,
  cleanValues,
  createReport,
  createType,
  deleteReport,
  deleteType,
  draftField,
  duplicateType,
  getReport,
  getType,
  listReports,
  listTypes,
  previousOf,
  publishReport,
  reopenReport,
  resolve,
  updateReport,
  updateType,
} from '../services/reports.js';

const langOf = (user: AuthUser, wanted?: unknown): Lang =>
  wanted === 'de' || wanted === 'en'
    ? wanted
    : user.locale === 'de' || user.locale === 'en'
      ? user.locale
      : getSettings().general.locale;

const TypeParams = Type.Object({ id: IdOf('The id of the report type, or the key of a built-in one') });
const ReportParams = Type.Object({ id: IdOf('The id of the report') });
const ScheduleParams = Type.Object({ id: IdOf('The id of the schedule') });

// ----- a layout -----
// The schema says what kind each part of a layout is. What a part may hold, `cleanDefinition` goes on deciding: it
// brings numbers into their range, cuts texts that are too long, and says in its own words what a field or a block
// lacks. The options of a block are taken as they come: which there are depends on the type of the block.

/** A text of a layout: the same in every language, or one per language. */
const Words = (description: string) =>
  Type.Optional(
    Type.Union([Type.String(), Type.Object({ en: Loose(), de: Loose() }), Type.Null()], {
      description: `${description}. Text, or an object with one text per language: en and de`,
    }),
  );
/** Something whose parts the service reads and checks: a filter, a measure, the options of a block. */
const Free = (description: string) => Type.Optional(Nullable(Type.Record(Type.String(), Type.Unknown()), description));
const Choices = (description: string) => Type.Optional(Nullable(Type.Array(Type.String()), description));
const Measures = (description: string) =>
  Type.Optional(Nullable(Type.Array(Type.Record(Type.String(), Type.Unknown())), description));

const Column = Type.Object({
  key: Loose('Lower-case letters, digits and underscores, starting with a letter'),
  label: Words('What the column is called. Left out: its key'),
  type: Loose('text, longtext, number or choice. Anything else: text'),
  options: Choices('choice: what there is to choose from, at most 30'),
});
const Field = Type.Object({
  key: Loose('Lower-case letters, digits and underscores, starting with a letter. No two fields have the same'),
  type: Loose(`What the field holds: ${FIELD_TYPES.join(', ')}`),
  label: Words('What the field is called. Left out: its key'),
  help: Words('What belongs in the field, shown to whoever fills it in'),
  options: Choices('choice: what there is to choose from, at most 50'),
  columns: Type.Optional(Nullable(Type.Array(Column), 'list: its columns, one to eight')),
  module: Loose('records: the key of the register the records are of'),
  filter: Free('records: which records are offered, as a condition or a group of conditions (all, any, not)'),
  limit: Type.Optional(Type.Number({ description: 'records: how many at most, 1 to 100. Left out: 10' })),
  measures: Measures(
    'calc: 1 to 8 measures, as a computed KPI has them. GET /api/report-sources lists the sources and their fields',
  ),
  formula: Loose('calc: how the measures make the value, such as 100 * a / b. Left out: the first measure'),
  unit: Loose('number and calc: the unit shown after the value, at most 12 characters'),
  decimals: Type.Optional(Type.Number({ description: 'number and calc: places after the point, 0 to 4' })),
});
const Block = Type.Object({
  id: Loose('Left out: made by the server'),
  type: Type.String({ description: `What the block shows: ${BLOCK_TYPES.join(', ')}` }),
  x: Type.Optional(Type.Number({ description: 'The column the block starts in, 0 to 11' })),
  y: Type.Optional(Type.Number({ description: 'The row the block starts in, from 0' })),
  w: Type.Optional(Type.Number({ description: 'How many of the twelve columns the block is wide. Left out: 6' })),
  h: Type.Optional(
    Type.Number({ description: 'How many rows the block is high: a page has 8, in the format a4p 12. Left out: 2' }),
  ),
  title: Words('The heading of the block'),
  options: Free(
    'What the editor sets for a block of this type, taken as it comes. Checked are a filter (dropped if it is not valid), measures with their formula, and the image of an image block: PNG, JPEG, WebP or SVG as a data URL below 400 KB',
  ),
});
const Page = Type.Object({
  id: Loose('Left out: made by the server'),
  title: Words('The title of the page'),
  hideIfEmpty: Type.Optional(Type.Boolean({ description: 'Leave the page out of a report in which it shows nothing' })),
  blocks: Type.Optional(Nullable(Type.Array(Block), 'The blocks of the page on a grid of twelve columns, at most 40')),
});
const Definition = Type.Object(
  {
    format: Loose(`${Object.keys(FORMATS).join(', ')}: a slide, or A4 landscape or portrait. Anything else: slide`),
    header: Type.Optional(
      Nullable(
        Type.Object({
          logo: Type.Optional(Type.Boolean({ description: 'Left out: true' })),
          title: Type.Optional(Type.Boolean({ description: 'Left out: true' })),
        }),
        'Whether the logo and the title of the report stand at the top of every page',
      ),
    ),
    footer: Type.Optional(
      Nullable(
        Type.Object({
          text: Words('The text at the bottom of every page. {{org}} stands for the name of the organisation'),
          pageNumbers: Type.Optional(Type.Boolean({ description: 'Left out: true' })),
          period: Type.Optional(Type.Boolean({ description: 'Left out: true' })),
        }),
        'What stands at the bottom of every page',
      ),
    ),
    fields: Type.Optional(
      Nullable(Type.Array(Field), 'What somebody fills in for each report, or the server works out. At most 60'),
    ),
    pages: Type.Optional(Nullable(Type.Array(Page), 'At most 60. Left out or empty: one empty page')),
  },
  { description: 'The layout: the format, the header and the footer, the fields, and the pages with their blocks' },
);

const NewType = Type.Object({
  name: Type.String({ description: 'Cut after 120 characters' }),
  description: Loose('Cut after 500 characters'),
  definition: Type.Optional(Nullable(Definition)),
  format: Loose('Without a definition: the format of the empty layout the type starts with'),
});
const TypeChange = Type.Object({
  name: Type.Optional(Type.String({ description: 'Cut after 120 characters' })),
  description: Type.Optional(Type.String({ description: 'Cut after 500 characters' })),
  definition: Type.Optional(Definition),
});
const Copy = Type.Object({
  name: Loose('The name of the copy. Left out or empty: the name of the original and "(copy)"'),
});

// ----- a period -----
const day = (description: string) => Type.Optional(Nullable(IsoDate, description));
const compared = (description: string) => Type.Optional(Emptyable(IsoDate, description));
/** A period and what it is compared with. A new report may also say these next to its other properties. */
const period = {
  start: day('The first day of the period'),
  end: day('The last day of the period'),
  compare: Loose('none: the report compares with nothing'),
  compareStart: compared(
    'The first day of the span to compare with. Without both days, or with the last before the first: the equally long span right before the period',
  ),
  compareEnd: compared('The last day of the span to compare with'),
};
const Period = Type.Object(period);
const Values = (description: string) =>
  Type.Optional(Nullable(Type.Record(Type.String(), Type.Unknown()), description));
const Language = (otherwise: string) => Loose(`en or de. ${otherwise}`);

const Preview = Type.Object({
  definition: Definition,
  period: Period,
  values: Values('What is filled in, by the key of its field'),
  language: Language('Anything else: the language of the caller'),
  title: Loose('The title of the report, cut after 200 characters'),
});

const NewReport = Type.Object({
  typeId: IdOf('The id of the report type, or the key of a built-in one'),
  title: Type.String({ description: 'Cut after 200 characters' }),
  language: Language('Anything else: the language of the installation'),
  period: Type.Optional(Nullable(Period, 'The period the report is about. Left out: start and end stand next to it')),
  ...period,
  copyFrom: Loose(
    'The id of a report of the same type to take the texts and lists from. Selections of records are not taken',
  ),
});
const ReportChange = Type.Object({
  title: Type.Optional(Type.String({ description: 'Cut after 200 characters' })),
  language: Language('Anything else: as it is'),
  period: Type.Optional(Nullable(Period, 'Left out or null: as it is')),
  values: Values(
    'What is filled in, by the key of its field. Fields that are left out stay as they are. Null empties a field, and gives a selection of records back to the server. A value that does not fit the type of its field is stored as empty',
  ),
});
const PreviousQuery = Type.Object({
  type: IdOf('The id of the report type'),
  before: Type.Optional(
    Type.Union([IsoDate, Type.Literal('')], {
      description: 'Only reports whose period ends on this day or before. Left out: the latest',
    }),
  ),
});
const FieldToDraft = Type.Object({ field: Type.String({ description: 'The key of a text or longtext field' }) });

// ----- a schedule -----
const Cadence = Type.Union(
  [Type.Literal('monthly'), Type.Literal('quarterly'), Type.Literal('half_yearly'), Type.Literal('yearly')],
  { description: 'How long a period is. A draft is made when a calendar period of that length has ended' },
);
/** What a new schedule and a change of one both take. Left out, a new one gets the default and a change changes nothing. */
const schedule = (leftOut: string) => ({
  copyPrevious: Type.Optional(
    Type.Boolean({ description: `Take the texts and lists from the report before. Left out: ${leftOut}` }),
  ),
  enabled: Type.Optional(Type.Boolean({ description: `Whether drafts are made. Left out: ${leftOut}` })),
});
const NewSchedule = Type.Object({
  typeId: IdOf('The id of the report type'),
  title: Type.String({
    description: 'The name of the period is added, for example "Q3 2026". Cut after 150 characters',
  }),
  cadence: Cadence,
  language: Loose('en or de. Anything else: en'),
  ...schedule('true'),
  startNow: Type.Optional(
    Type.Boolean({ description: 'Also make the draft for the period that has just ended, right away' }),
  ),
});
const ScheduleChange = Type.Object({
  typeId: Type.Optional(IdOf('The id of the report type')),
  title: Type.Optional(Type.String({ description: 'Cut after 150 characters' })),
  cadence: Type.Optional(Nullable(Cadence, 'Left out or null: as it is')),
  language: Loose('en or de. Left out or null: as it is. Anything else: en'),
  ...schedule('as it is'),
});

export function registerReportRoutes(app: App): void {
  const read = ['reports.read', 'reports.write', 'reports.design'];

  app.get('/api/report-types', { schema: { summary: 'Report types' } }, async (req): Promise<ReportTypeSummary[]> => {
    need(req, ...read);
    return listTypes();
  });
  const type = { summary: 'A report type with its layout', params: TypeParams };
  app.get('/api/report-types/:id', { schema: type }, async (req) => {
    need(req, ...read);
    return getType(req.params.id);
  });
  const newType = {
    summary: 'Create a report type',
    description:
      'Without a definition the type starts with one empty page. A layout is checked and brought into shape: blocks are kept on the grid, texts that are too long are cut, and the answer holds the layout as it was saved.',
    body: NewType,
    answers: created('The report type, with its layout'),
  };
  app.post('/api/report-types', { schema: newType }, async (req, reply) => {
    need(req, 'reports.design');
    reply.code(201);
    return createType(req.body, actorOf(req));
  });
  const changeType = {
    summary: 'Change a report type',
    description:
      'What is left out stays as it is. A definition replaces the whole layout. A built-in type cannot be changed: copy it and change the copy. Reports that are published keep the layout they were published with.',
    params: TypeParams,
    body: TypeChange,
  };
  app.patch('/api/report-types/:id', { schema: changeType }, async (req) => {
    need(req, 'reports.design');
    return updateType(req.params.id, req.body, actorOf(req));
  });
  const copyType = {
    summary: 'Copy a report type',
    params: TypeParams,
    body: Copy,
    answers: created('The copy, with its layout'),
  };
  app.post('/api/report-types/:id/duplicate', { schema: copyType }, async (req, reply) => {
    need(req, 'reports.design');
    reply.code(201);
    return duplicateType(req.params.id, req.body.name, actorOf(req));
  });
  const discardType = {
    summary: 'Delete a report type',
    description: 'Not a built-in one, and not while reports of the type exist.',
    params: TypeParams,
    answers: { 200: 'Deleted' },
  };
  app.delete('/api/report-types/:id', { schema: discardType }, async (req) => {
    need(req, 'reports.design');
    deleteType(req.params.id, actorOf(req));
    return { ok: true };
  });

  /** What the editor offers to choose from: registers with fields, KPIs, frameworks, ready-made figures. */
  const offered = { summary: 'Registers, fields, KPIs, frameworks and ready-made figures a report type can use' };
  app.get('/api/report-sources', { schema: offered }, async (req) => {
    const user = need(req, 'reports.design', 'reports.write');
    const k = await sourceInfo();
    return {
      ...sources(user, langOf(user)),
      calc: { topdesk: k.topdesk, m365: k.m365, ops: k.ops, aggregates: k.aggregates, frequencies: [], presets: [] },
    };
  });

  /** Fills a layout that is not saved yet, so the editor can show real data while somebody designs. */
  const preview = {
    summary: 'Fill an unsaved layout with the data of a period',
    description:
      'Nothing is saved. The answer holds the layout as it would be saved, and the data the caller may read. At most 120 a minute.',
    body: Preview,
    answers: { 200: 'The layout and its data' },
  };
  app.post(
    '/api/report-types/preview',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } }, schema: preview },
    async (req) => {
      const user = need(req, 'reports.design');
      const body = req.body;
      const definition = cleanDefinition(body.definition);
      return {
        definition,
        data: await resolve(
          definition,
          cleanPeriod(body.period),
          cleanValues(definition, body.values),
          langOf(user, body.language),
          user,
          (body.title ?? '').slice(0, 200),
        ),
      };
    },
  );

  // Scheduled reports: drafts that appear by themselves when a period has ended.
  const schedules = { summary: 'Schedules that create a draft report when a calendar period has ended' };
  app.get('/api/report-schedules', { schema: schedules }, async (req) => {
    need(req, ...read);
    return listSchedules();
  });
  const newSchedule = {
    summary: 'Create a report schedule',
    description:
      'The first draft is made when the period that is running now has ended, and whoever set up the schedule is told. With startNow, the draft for the period that has just ended is made as well.',
    body: NewSchedule,
    answers: created('The schedule'),
  };
  app.post('/api/report-schedules', { schema: newSchedule }, async (req, reply) => {
    need(req, 'reports.write');
    reply.code(201);
    return createSchedule(req.body, actorOf(req));
  });
  const changeSchedule = {
    summary: 'Change a report schedule',
    description: 'What is left out stays as it is.',
    params: ScheduleParams,
    body: ScheduleChange,
  };
  app.patch('/api/report-schedules/:id', { schema: changeSchedule }, async (req) => {
    need(req, 'reports.write');
    return updateSchedule(req.params.id, req.body, actorOf(req));
  });
  const discardSchedule = {
    summary: 'Delete a report schedule. Reports it created stay.',
    params: ScheduleParams,
    answers: { 200: 'Deleted' },
  };
  app.delete('/api/report-schedules/:id', { schema: discardSchedule }, async (req) => {
    need(req, 'reports.write');
    deleteSchedule(req.params.id, actorOf(req));
    return { ok: true };
  });

  const list = {
    summary: 'Reports',
    description: 'The 500 with the latest period, and what the caller may do with reports.',
  };
  app.get('/api/reports', { schema: list }, async (req): Promise<ReportList> => {
    const user = need(req, ...read);
    return { reports: listReports(), can: { write: can(user, 'reports.write'), design: can(user, 'reports.design') } };
  });
  const newReport = {
    summary: 'Create a draft report for a period',
    description:
      'The period stands under period, or as start and end next to the other properties. The comparison is the equally long span right before the period, unless the request names another or none.',
    body: NewReport,
    answers: created('The id of the report'),
  };
  app.post('/api/reports', { schema: newReport }, async (req, reply) => {
    need(req, 'reports.write');
    reply.code(201);
    return createReport(req.body, actorOf(req));
  });
  const previous = {
    summary: 'The report of the same type before a date, to copy texts from',
    querystring: PreviousQuery,
    answers: { 200: 'Under previous: the id, the title and the last day of the report, or null' },
  };
  app.get('/api/reports/previous', { schema: previous }, async (req) => {
    need(req, ...read);
    return { previous: previousOf(req.query.type, req.query.before || undefined) };
  });
  const report = {
    summary: 'A report with its layout and data: current data for a draft, frozen data once published',
    description: 'A draft holds what the caller may read. A published report holds what its publisher could read.',
    params: ReportParams,
  };
  app.get('/api/reports/:id', { schema: report }, async (req) => {
    const user = need(req, ...read);
    const found = await getReport(req.params.id, user);
    return { ...found, can: { write: can(user, 'reports.write') } };
  });
  const changeReport = {
    summary: 'Fill in fields of a draft or change its title or period',
    description: 'What is left out stays as it is. A published report cannot be changed: reopen it first.',
    params: ReportParams,
    body: ReportChange,
    answers: { 200: 'The id of the report' },
  };
  app.patch('/api/reports/:id', { schema: changeReport }, async (req) => {
    need(req, 'reports.write');
    return updateReport(req.params.id, req.body, actorOf(req));
  });
  const publish = {
    summary: 'Freeze layout and data',
    description:
      'The report keeps the layout and the data of this moment, as the caller may read them, whatever changes afterwards.',
    params: ReportParams,
    answers: { 200: 'The id of the report' },
  };
  app.post('/api/reports/:id/publish', { schema: publish }, async (req) => {
    const user = need(req, 'reports.write');
    return publishReport(req.params.id, user, actorOf(req));
  });
  const draft = {
    summary: 'AI draft for a text field from the data of the report',
    description:
      'Needs an AI connection, and the setting that lets records be sent to its provider. Nothing is saved: the answer is the text to put into the field. At most 20 a minute.',
    params: ReportParams,
    body: FieldToDraft,
    answers: { 200: 'The text, and the model that wrote it' },
  };
  app.post(
    '/api/reports/:id/draft',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } }, schema: draft },
    async (req) => {
      const user = need(req, 'reports.write');
      return draftField(req.params.id, req.body.field, user);
    },
  );
  const reopen = {
    summary: 'Turn a published report back into a draft',
    description: 'The frozen layout and data are dropped: the draft shows current data again.',
    params: ReportParams,
    answers: { 200: 'The id of the report' },
  };
  app.post('/api/reports/:id/reopen', { schema: reopen }, async (req) => {
    need(req, 'reports.write');
    return reopenReport(req.params.id, actorOf(req));
  });
  const discard = { summary: 'Delete a report', params: ReportParams, answers: { 200: 'Deleted' } };
  app.delete('/api/reports/:id', { schema: discard }, async (req) => {
    need(req, 'reports.write');
    deleteReport(req.params.id, actorOf(req));
    return { ok: true };
  });
}
