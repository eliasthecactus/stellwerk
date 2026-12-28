import { expect, test } from '@playwright/test';
import { ADMIN } from './helpers';

// The one test that signs in through the page: it starts without a session.
test.use({ storageState: { cookies: [], origins: [] } });

test('somebody signs in, lands where they wanted to go, and signs out', async ({ page }) => {
  await page.goto('/work');
  await expect(page).toHaveURL(/\/login\?next=/);

  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'My work', level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/work$/);

  await page.getByRole('banner').getByRole('button', { name: 'Administrator' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page.getByLabel('Email')).toBeVisible();

  // The session is gone on the server too, not only in this tab.
  await page.goto('/work');
  await expect(page).toHaveURL(/\/login/);
});
