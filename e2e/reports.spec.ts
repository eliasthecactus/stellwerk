import { expect, test, type APIRequestContext } from '@playwright/test';
import { SESSION, api, createRecord, unique } from './helpers';

// Wide enough for the fields of a draft to stand in a column of their own, beside the pages of the report.
test.use({ storageState: SESSION.admin, viewport: { width: 1280, height: 720 } });

const day = (fromToday: number) => {
  const d = new Date();
  d.setDate(d.getDate() + fromToday);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * A draft of a report type with one field to fill in: records of the register of assets. A report shows the records
 * there were at the end of its period, so the period ends after today: a record made by the test is among them.
 */
async function draftWithRecords(request: APIRequestContext) {
  const type = await api<{ id: string }>(request, 'POST', '/api/report-types', {
    name: unique('Asset review'),
    definition: { fields: [{ key: 'assets', type: 'records', module: 'assets', label: 'Assets to show' }] },
  });
  return api<{ id: string }>(request, 'POST', '/api/reports', {
    typeId: type.id,
    title: unique('Asset review'),
    start: day(-60),
    end: day(30),
  });
}

// The dialog was drawn inside the column of the fields, which stays in view while the pages scroll. The pages, the
// sidebar and the top bar lay over it: half of the dialog was covered, its buttons with it.
test('the records of a report are chosen in a dialog that lies over the pages', async ({ page }) => {
  const asset = await createRecord(page.request, 'assets', unique('Billing database'), { type: 'application' });
  const report = await draftWithRecords(page.request);

  await page.goto(`/reports/${report.id}`);
  await page.getByRole('button', { name: 'Choose', exact: true }).click();
  const picker = page.getByRole('dialog');
  await expect(picker).toContainText('Choose records');
  await expect(picker.getByPlaceholder('Search')).toBeFocused();

  await picker.getByPlaceholder('Search').fill(asset.title);
  await picker.getByRole('checkbox', { name: asset.title }).check();
  // A click of the mouse, where the button is drawn: it only arrives if nothing lies over the button.
  await picker.getByRole('button', { name: 'Use (1)' }).click();
  await expect(picker).toBeHidden();

  // The choice is saved, and the server answers with the one record that was chosen.
  const fields = page.getByRole('main').locator('section').filter({ hasText: 'Content of this report' });
  await expect(fields).toContainText('Chosen by hand · 1');
  await expect(fields).toContainText(asset.title);
  await page.reload();
  await expect(fields).toContainText('Chosen by hand · 1');
});

// A dialog is drawn beside the app and no longer inside it. What is true of the app has to be true of the dialog too.
test('a dialog that is open is left off the paper and lies under the search', async ({ page }) => {
  const report = await draftWithRecords(page.request);
  await page.goto(`/reports/${report.id}`);
  await page.getByRole('button', { name: 'Choose', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Choose records' });
  await expect(picker).toBeVisible();

  // On paper there are the pages of the report and nothing else.
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.report-print .report-page').first()).toBeVisible();
  await expect(picker).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await expect(picker).toBeVisible();

  // The search opens over the dialog, where it can be seen and clicked.
  await page.keyboard.press('Control+k');
  const search = page.getByRole('dialog', { name: 'Search or jump to…' });
  await search.getByPlaceholder('Search or jump to…').click();
  await expect(search.getByPlaceholder('Search or jump to…')).toBeFocused();
});
