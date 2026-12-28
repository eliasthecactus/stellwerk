import { expect, test } from '@playwright/test';
import { SECOND, SESSION, createRecord, unique } from './helpers';

test.use({ storageState: SESSION.admin });

// 0.37.2: in Safari the person was removed again by the same click that picked them. The search result is taken away
// by its own click, and the label around the field then pressed the first button left in it: the cross of the chip.
test('a person picked in a form field stays picked', async ({ page }) => {
  const asset = await createRecord(page.request, 'assets', unique('Payroll system'), { type: 'application' });
  await page.goto(`/m/assets/${asset.id}`);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const form = page.getByRole('dialog');

  await form.getByPlaceholder('Search for a person…').fill(SECOND.name.slice(0, 4));
  await form.getByRole('button', { name: new RegExp(SECOND.email) }).click();

  const chip = form.getByRole('button', { name: `Remove ${SECOND.name}` });
  await expect(chip).toBeVisible();
  // Nothing takes the person away again once the click is over.
  await page.waitForTimeout(500);
  await expect(chip).toBeVisible();
  await expect(form.getByPlaceholder('Search for a person…')).toHaveValue('');

  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();
  await expect(page.getByRole('main')).toContainText(SECOND.name);

  // The cross still does its work.
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await form.getByRole('button', { name: `Remove ${SECOND.name}` }).click();
  await expect(form.getByRole('button', { name: `Remove ${SECOND.name}` })).toBeHidden();
});
