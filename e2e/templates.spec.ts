import { expect, test } from '@playwright/test';
import type { PeopleFound, TemplateDetail, TemplateOrigin, TemplateUpdate } from '../server/src/shared';
import { SESSION, api } from './helpers';

test.use({ storageState: SESSION.admin });

type Made = { record: { id: string; ref: string } };

test('a template is found, becomes a draft, and goes to review only when it is filled in', async ({ page }) => {
  // Nothing is fetched from elsewhere by opening the library.
  const outside: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith(new URL(page.url() === 'about:blank' ? r.url() : page.url()).origin)) outside.push(r.url());
  });
  await page.goto('/m/bc_plans');
  await page.getByRole('link', { name: 'From a template' }).click();
  await expect(page.getByRole('combobox', { name: 'Register' })).toHaveValue('bc_plans');
  await page.getByRole('searchbox').fill('konto geknackt');
  await expect(page.getByText('No template matches.')).toBeVisible();
  await page.getByRole('searchbox').fill('gehacktes konto');
  await page.getByRole('link', { name: 'Compromised account' }).click();

  await page.getByRole('combobox', { name: 'Language' }).selectOption('de');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kompromittiertes Konto');
  await page.getByRole('button', { name: 'Use this template' }).click();
  await expect(page).toHaveURL(/\/m\/bc_plans\/[0-9a-f-]+$/);
  // What is to be filled in comes first, and can wait.
  await page.getByRole('dialog').getByRole('button', { name: 'Later' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kompromittiertes Konto');
  const main = page.getByRole('main');
  await expect(main).toContainText('Still to be filled in');
  await expect(main).toContainText('Made from Kompromittiertes Konto');

  await page.getByRole('button', { name: 'Submit for review' }).click();
  const submit = page.getByRole('dialog');
  await submit.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(page.getByText('placeholders that are still to be filled in')).toBeVisible();
  expect(outside).toEqual([]);
});

test('a person is looked up for a gap, and the name and the number go into the document', async ({ page }) => {
  const { record } = await api<Made>(page.request, 'POST', '/api/templates/playbook-compromised-account/import', {
    language: 'en',
  });
  // There is no Microsoft 365 in the tests, so its answer is made up here.
  const people: PeopleFound = {
    items: [
      {
        name: 'Anna Muster',
        email: 'anna@example.com',
        source: 'm365',
        phones: [
          { kind: 'mobile', number: '079 000 00 01' },
          { kind: 'office', number: '031 000 00 01' },
        ],
      },
      { name: 'Ben Beispiel', email: 'ben@example.com', source: 'user', phones: [] },
    ],
    note: null,
  };
  const asked: string[] = [];
  await page.route('**/api/people/search?*', (r) => {
    asked.push(new URL(r.request().url()).search);
    return r.fulfill({ json: people });
  });
  await page.goto(`/m/bc_plans/${record.id}`);
  await page.getByRole('button', { name: 'Fill in' }).click();
  const dialog = page.getByRole('dialog', { name: 'Fill in: Compromised account' });
  const lead = dialog.getByRole('combobox', { name: 'Lead, IT on call (name, phone)' });
  await lead.fill('anna');
  await dialog.getByRole('option', { name: /Anna Muster.*031 000 00 01/ }).click();
  await expect(lead).toHaveValue('Anna Muster, 031 000 00 01');
  // With the keys alone. Escape closes the list and leaves the dialog open.
  const deputy = dialog.getByRole('combobox', { name: 'deputy (name, phone)' });
  await deputy.fill('be');
  await expect(dialog.getByRole('option')).toHaveCount(3);
  await deputy.press('Escape');
  await expect(dialog.getByRole('option')).toHaveCount(0);
  await deputy.fill('ben');
  await expect.poll(() => asked.length).toBe(3);
  await expect(dialog.getByRole('option')).toHaveCount(3);
  await deputy.press('ArrowUp');
  await deputy.press('Enter');
  await expect(deputy).toHaveValue('Ben Beispiel, [[phone]]');
  // Anything else is typed as it is.
  await dialog.getByRole('textbox', { name: /authorities, customers, insurance/ }).fill('our insurance');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();

  expect(asked).toEqual(['anna', 'be', 'ben'].map((q) => `?phones=true&q=${q}`));
  const main = page.getByRole('main');
  await expect(main).toContainText('Lead, IT on call: Anna Muster, 031 000 00 01, deputy Ben Beispiel, [[phone]]');
  await expect(main).toContainText('Check which other reports are due: our insurance.');
});

test('chosen entries of a set are added to their register, in the chosen language', async ({ page }) => {
  // The browsers share one database: what the run before has added could not be chosen again.
  const set = await api<TemplateDetail>(page.request, 'GET', '/api/templates/set-context-issues');
  for (const { there } of set.list ?? [])
    if (there) await api(page.request, 'DELETE', `/api/records/context_issues/${there.id}`);

  await page.goto('/m/context_issues');
  await page.getByRole('link', { name: 'From a template' }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Internal and external issues');
  await page.getByRole('combobox', { name: 'Language' }).selectOption('de');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Interne und externe Themen');
  const all = page.getByRole('checkbox', { name: 'Choose all' });
  await all.uncheck();
  await expect(page.getByRole('button', { name: /Add to the register/ })).toBeDisabled();
  await page.getByRole('checkbox', { name: 'Klimawandel' }).check();
  await page.getByRole('checkbox', { name: 'Fachkräftemangel' }).check();
  await page.getByRole('button', { name: 'Add to the register (2)' }).click();

  await expect(page).toHaveURL(/\/m\/context_issues$/);
  await expect(page.getByRole('link', { name: 'Klimawandel' })).toBeVisible();
  // They are marked when one comes back for more.
  await page.goto('/templates/set-context-issues');
  await expect(page.getByRole('checkbox', { name: 'Climate change' })).toBeDisabled();
  await expect(page.getByRole('listitem').filter({ hasText: 'Climate change' })).toContainText('There already: ');
  await expect(page.getByRole('button', { name: /Add to the register/ })).toHaveText(/\(\d+\)/);
});

test('a newer version is compared field by field, and only the choice is sent', async ({ page }) => {
  const { record } = await api<Made>(page.request, 'POST', '/api/templates/playbook-ransomware/import', {
    language: 'en',
  });
  const base = `**/api/records/bc_plans/${record.id}/template`;
  // The library of this version is the newest there is, so the newer one is made up here.
  const origin = await api<TemplateOrigin>(page.request, 'GET', `/api/records/bc_plans/${record.id}/template`);
  const newer = { version: 2, updated: '2027-02-01', changes: 'A clearer start.', skipped: false };
  await page.route(base, (r) => r.fulfill({ json: { ...origin, newer } }));
  const field = { conflicts: [], merged: null };
  const update: TemplateUpdate = {
    from: 1,
    to: 2,
    changes: newer.changes,
    recordVersion: 7,
    fields: [
      { ...field, key: 'activation', mine: 'Old start', theirs: 'New start', suggestion: 'theirs' },
      {
        key: 'steps',
        mine: '1. Mine\n2. Last',
        theirs: '1. Theirs\n2. New\n3. Last',
        merged: '1. Mine\n2. New\n3. Last',
        conflicts: [{ mine: 'Mine', theirs: 'Theirs' }],
        suggestion: 'merged',
      },
    ],
  };
  let sent: unknown;
  await page.route(`${base}/update`, (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: update });
    sent = r.request().postDataJSON();
    return r.fulfill({ json: {} });
  });

  await page.goto(`/m/bc_plans/${record.id}`);
  await expect(page.getByText('Version 2 of the template is available')).toBeVisible();
  await page.getByRole('button', { name: 'Compare' }).click();
  const dialog = page.getByRole('dialog');
  const steps = dialog.getByRole('group', { name: 'Recovery steps' });
  await expect(steps.getByRole('radio', { name: 'Bring both together' })).toBeChecked();
  // A step that only got another number does not count as changed.
  await expect(steps.locator('pre')).toHaveText(/1\. Mine\s*\+ 2\. New\s*3\. Last/);
  await expect(steps).toContainText('Your text stays; the template says:');
  await dialog.getByRole('group', { name: 'Activation' }).getByRole('radio', { name: 'Keep my text' }).check();
  await dialog.getByRole('button', { name: 'Take over the selection' }).click();
  await expect(dialog).toBeHidden();
  expect(sent).toEqual({ version: 2, recordVersion: 7, take: { activation: 'mine', steps: 'merged' } });
});
