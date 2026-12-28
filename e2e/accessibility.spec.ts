import AxeBuilder from '@axe-core/playwright';
import { type APIRequestContext, type Page, test as base, expect } from '@playwright/test';
import { SESSION, api, createRecord, personalToken, unique } from './helpers';

/**
 * Every page of the application is opened and read by axe, in the light and in the dark theme. A finding that axe
 * rates serious or critical fails the test of that page.
 *
 * A new page is one line in `SIGNED_IN` or `SIGNED_OUT` below. What is behind a click (a dialog, a menu, a tab
 * without an address of its own) is not opened here, and each page is read at one window size.
 */

/** A list page and a record page are scanned for each register. The set-up fails when the server has one more. */
const REGISTERS = [
  'assets',
  'risks',
  'threats',
  'controls',
  'evidence',
  'policies',
  'exceptions',
  'vulnerabilities',
  'incidents',
  'suppliers',
  'audits',
  'findings',
  'objectives',
  'context_issues',
  'interested_parties',
  'obligations',
  'bia',
  'trainings',
  'bc_plans',
  'bc_exercises',
  'processing_activities',
  'dpias',
  'corrective_actions',
  'audit_programme',
  'tasks',
] as const;

/** The tabs of the settings. Each has an address of its own. */
const SETTINGS = [
  'general',
  'branding',
  'sso',
  'scim',
  'mail',
  'isms',
  'ai',
  'integrations',
  'certificates',
  'access',
  'backup',
] as const;

/** Why the contrast is not checked on the page that shows the heat map of the risk method with its scores. */
const HEAT_MAP =
  'The orange and the red cells of the heat map have white numbers (TONES in web/src/scales.ts): 2.1 to 1 on orange ' +
  'and 3.4 to 1 on red. Dark numbers or darker cells change how the heat map looks, here and on the dashboard, ' +
  'which is for the owner of the design to decide.';

/** Why the contrast is not checked on the two pages that show the pages of a report. */
const REPORT_INK =
  'The pages of a report have colours of their own (INK in web/src/report/model.ts), the same on screen, on paper ' +
  'and in PowerPoint. Its faint grey for footers and small notes is 2.6 to 1 on white. Darkening it changes how ' +
  'every report looks, which is for the owner of the design to decide.';

type Row = { id: string };

/** Looks up what the pages with an id in their address show, and makes what the example data does not have. */
async function collect(admin: APIRequestContext) {
  const get = <T>(path: string) => api<T>(admin, 'GET', path);

  const meta = await get<{ modules: { key: string }[] }>('/api/meta');
  expect(meta.modules.map((m) => m.key).sort(), 'REGISTERS names every register of the server').toEqual(
    [...REGISTERS].sort(),
  );

  // The first record of each register by its reference: one of the example data, whatever other tests have made.
  const record: Record<string, string> = {};
  for (const key of REGISTERS) {
    const { items } = await get<{ items: Row[] }>(`/api/records/${key}?sort=ref&order=asc&limit=1`);
    record[key] = (items[0] ?? (await createRecord(admin, key, unique('Scanned')))).id;
  }

  // A management review is an audit with a card of its own.
  const audits = await get<{ items: (Row & { data: { type?: string } })[] }>('/api/records/audits?limit=1000');
  const managementReview = (
    audits.items.find((a) => a.data.type === 'management_review') ??
    (await createRecord(admin, 'audits', unique('Management review'), { type: 'management_review' }))
  ).id;

  // Something in the recycle bin.
  if (!(await get<{ items: Row[] }>('/api/recycle-bin')).items.length) {
    const gone = await createRecord(admin, 'tasks', unique('Deleted'));
    await api(admin, 'DELETE', `/api/records/tasks/${gone.id}`);
  }

  // A form that was sent to somebody outside. Its link is given once, when it is made.
  const [form] = await get<Row[]>('/api/forms');
  const formRequest = await api<{ id: string; url: string }>(admin, 'POST', '/api/form-requests', {
    formId: form.id,
    recipientName: 'Jonas Meier',
    recipientEmail: 'jonas@alpenblick.example',
    notify: false,
  });

  const [workflow] = await get<Row[]>('/api/workflows');
  const [kpi] = await get<Row[]>('/api/kpis');
  const [reportType] = await get<Row[]>('/api/report-types');
  const { reports } = await get<{ reports: Row[] }>('/api/reports');
  const report =
    reports[0] ??
    (await api<Row>(admin, 'POST', '/api/reports', {
      typeId: reportType.id,
      title: unique('Scanned report'),
      start: '2026-01-01',
      end: '2026-03-31',
    }));

  // A policy to acknowledge: the campaign, what the administrator has to confirm, and somebody outside.
  const [acknowledgement] = await get<Row[]>('/api/acknowledgements');
  const [myAcknowledgement] = await get<Row[]>('/api/acknowledgements/mine');
  const { recipients } = await get<{ recipients: (Row & { external: boolean })[] }>(
    `/api/acknowledgements/${acknowledgement.id}`,
  );
  const outside = recipients.find((r) => r.external);
  if (!outside) throw new Error('The example data has no acknowledgement for somebody outside');

  // Trainings and access reviews.
  const mine = await get<{ trainings: Row[]; reviews: Row[] }>('/api/campaigns/mine');
  const trainings = await get<(Row & { status: string })[]>('/api/campaigns?kind=training');
  const training = trainings.find((c) => c.status === 'closed') ?? trainings[0];
  const [accessReview] = await get<Row[]>('/api/campaigns?kind=access_review');

  return {
    record,
    managementReview,
    form: form.id,
    formRequest: formRequest.id,
    publicForm: new URL(formRequest.url).pathname,
    workflow: workflow.id,
    kpi: kpi.id,
    reportType: reportType.id,
    report: report.id,
    acknowledgement: acknowledgement.id,
    myAcknowledgement: myAcknowledgement.id,
    publicAcknowledgement: `/a/${personalToken(`acknowledgement:${outside.id}`)}`,
    training: training.id,
    myTraining: mine.trainings[0].id,
    publicTraining: `/c/${personalToken(`campaign-item:${mine.trainings[0].id}`)}`,
    accessReview: accessReview.id,
    myReview: mine.reviews[0].id,
  };
}

type Ids = Awaited<ReturnType<typeof collect>>;

type Target = {
  /** What the page is, for the name of its test. */
  name: string;
  /** Its address. A function when the address holds an id. */
  path: string | ((ids: Ids) => string);
  /** A text that shows the page has loaded, for a page without a heading of the first level. */
  shows?: string;
  /** Rules of axe that are not checked on this page, each with the reason why. */
  except?: Record<string, string>;
};

const SIGNED_OUT: Target[] = [
  { name: 'the sign-in page', path: '/login' },
  // A form for somebody outside is light in both themes: the page takes the dark theme off.
  { name: 'a form for somebody outside', path: (ids) => ids.publicForm },
  { name: 'a policy for somebody outside to acknowledge', path: (ids) => ids.publicAcknowledgement },
  { name: 'a training for somebody outside to confirm', path: (ids) => ids.publicTraining },
];

const SIGNED_IN: Target[] = [
  { name: 'the dashboard', path: '/' },
  { name: 'My work', path: '/work' },
  ...REGISTERS.flatMap((key): Target[] => [
    { name: `the list of ${key}`, path: `/m/${key}` },
    { name: `a record of ${key}`, path: (ids) => `/m/${key}/${ids.record[key]}` },
  ]),
  { name: 'a management review', path: (ids) => `/m/audits/${ids.managementReview}` },
  { name: 'the forms', path: '/forms' },
  { name: 'a form', path: (ids) => `/forms/${ids.form}` },
  { name: 'a form that was sent', path: (ids) => `/forms/requests/${ids.formRequest}` },
  { name: 'the workflows', path: '/workflows' },
  { name: 'a workflow', path: (ids) => `/workflows/${ids.workflow}` },
  { name: 'the frameworks', path: '/frameworks' },
  { name: 'a framework', path: '/frameworks/iso27001' },
  { name: 'two frameworks compared', path: '/frameworks/iso27001/compare/nis2' },
  { name: 'the key figures', path: '/kpis' },
  { name: 'a key figure', path: (ids) => `/kpis/${ids.kpi}` },
  { name: 'the acknowledgements', path: '/acknowledgements' },
  { name: 'an acknowledgement campaign', path: (ids) => `/acknowledgements/${ids.acknowledgement}` },
  { name: 'a policy to acknowledge', path: (ids) => `/acknowledgements/mine/${ids.myAcknowledgement}` },
  { name: 'the training campaigns', path: '/training-campaigns' },
  { name: 'a training campaign', path: (ids) => `/training-campaigns/${ids.training}` },
  { name: 'a training to confirm', path: (ids) => `/training-campaigns/mine/${ids.myTraining}` },
  { name: 'the access reviews', path: '/access-reviews' },
  { name: 'an access review', path: (ids) => `/access-reviews/${ids.accessReview}` },
  { name: 'the accounts to review', path: (ids) => `/access-reviews/${ids.myReview}/review` },
  { name: 'the reports', path: '/reports' },
  { name: 'a report', path: (ids) => `/reports/${ids.report}`, except: { 'color-contrast': REPORT_INK } },
  {
    name: 'a report type',
    path: (ids) => `/reports/types/${ids.reportType}`,
    shows: 'Click or drag onto the page.',
    except: { 'color-contrast': REPORT_INK },
  },
  { name: 'the gap check', path: '/gaps' },
  { name: 'the recycle bin', path: '/recycle-bin' },
  { name: 'the reuse of evidence', path: '/evidence-reuse' },
  { name: 'the assistant', path: '/ask' },
  { name: 'the registers of the administration', path: '/admin/registers' },
  { name: 'the users', path: '/admin/users' },
  { name: 'the groups', path: '/admin/groups' },
  { name: 'the roles', path: '/admin/roles' },
  ...SETTINGS.map((tab): Target => ({
    name: `the settings, tab ${tab}`,
    path: `/admin/settings?tab=${tab}`,
    except: tab === 'isms' ? { 'color-contrast': HEAT_MAP } : undefined,
  })),
  { name: 'the audit log', path: '/admin/audit' },
  { name: 'the profile', path: '/profile' },
  { name: 'the page for developers', path: '/developers' },
  { name: 'the documentation', path: '/docs' },
  { name: 'a page of the documentation', path: '/docs/guide/records' },
  { name: 'an address that does not exist', path: '/nowhere', shows: 'Page not found' },
];

/** What axe rates as serious or critical on the page as it stands, one line per rule with the elements it names. */
async function seriousFindings(page: Page, except: string[] = []) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .disableRules(except)
    .analyze();
  return violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id} (${v.impact}): ${v.help}\n${v.nodes.map((n) => `    ${n.target.join(' ')}`).join('\n')}`);
}

const test = base.extend<object, { ids: Ids }>({
  // Once for all pages: the ids are the same for each of them.
  ids: [
    async ({ playwright }, use, workerInfo) => {
      const admin = await playwright.request.newContext({
        baseURL: workerInfo.project.use.baseURL,
        ignoreHTTPSErrors: true,
        storageState: SESSION.admin,
      });
      await use(await collect(admin));
      await admin.dispose();
    },
    { scope: 'worker' },
  ],
});

function scan(target: Target) {
  test(`${target.name} has no serious accessibility finding`, async ({ page, ids }) => {
    // A page fetches what it shows after it has opened, and shows a spinner until then.
    await page.goto(typeof target.path === 'string' ? target.path : target.path(ids), { waitUntil: 'networkidle' });
    const loaded = target.shows ? page.getByText(target.shows) : page.getByRole('heading', { level: 1 });
    await expect(loaded.first()).toBeVisible();
    await expect(page.locator('.animate-spin')).toHaveCount(0);
    expect(await seriousFindings(page, Object.keys(target.except ?? {}))).toEqual([]);
  });
}

// Chromium only. axe reads the elements of a page and their styles, which hardly depend on the engine, and two
// hundred pages take minutes: WebKit would double them, in a job of continuous integration that ends after twenty.
test.skip(({ browserName }) => browserName !== 'chromium', 'The accessibility scan runs in Chromium');

for (const theme of ['light', 'dark'] as const)
  test.describe(`in the ${theme} theme`, () => {
    // Without a choice of its own the application follows the system, which is what the browser is told here.
    test.use({ colorScheme: theme });

    test.describe('without a session', () => {
      test.use({ storageState: { cookies: [], origins: [] } });
      for (const target of SIGNED_OUT) scan(target);
    });

    test.describe('signed in', () => {
      test.use({ storageState: SESSION.admin });
      for (const target of SIGNED_IN) scan(target);
    });
  });
