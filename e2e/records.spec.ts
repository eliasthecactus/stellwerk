import { expect, test } from '@playwright/test';
import { SESSION, createRecord, row, unique } from './helpers';

test.use({ storageState: SESSION.admin });

test('a risk is created, edited and linked to another record', async ({ page }) => {
  const title = unique('Laptop lost on a train');
  const other = await createRecord(page.request, 'assets', unique('Field laptops'), { type: 'hardware' });

  await page.goto('/m/risks');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Title').fill(title);
  await row(form, 'Likelihood').first().getByText('Likely', { exact: true }).click();
  await row(form, 'Impact').first().getByText('Major', { exact: true }).click();
  await form.getByRole('button', { name: 'Save' }).click();

  // The new risk opens, with the score worked out from the two values: 4 x 4.
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/m\/risks\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('main')).toContainText('16');

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await form.getByLabel('Description').fill('Unencrypted notes on the device.');
  await form.getByRole('combobox', { name: 'Treatment', exact: true }).selectOption({ label: 'Mitigate' });
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();
  await expect(page.getByRole('main')).toContainText('Unencrypted notes on the device.');
  await expect(page.getByRole('main')).toContainText('Mitigate');

  await page.getByRole('button', { name: 'Add link' }).click();
  const link = page.getByRole('dialog', { name: 'Add link' });
  await link.getByLabel('Relation').selectOption('affects');
  await link.getByPlaceholder('Search for a record…').fill(other.title);
  await link.getByRole('button', { name: new RegExp(other.ref) }).click();
  await expect(link).toBeHidden();
  await expect(page.getByRole('main').getByRole('link', { name: new RegExp(other.title) })).toBeVisible();

  // The link is there from the other side as well.
  await page
    .getByRole('main')
    .getByRole('link', { name: new RegExp(other.title) })
    .click();
  await expect(page.getByRole('heading', { name: other.title, level: 1 })).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', { name: new RegExp(title) })).toBeVisible();

  // And it is kept: a reload shows what the server has.
  await page.reload();
  await expect(page.getByRole('main').getByRole('link', { name: new RegExp(title) })).toBeVisible();
});
