import { expect, test } from '@playwright/test';
import type { TemplateOrigin, TemplateUpdate } from '../server/src/shared';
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
