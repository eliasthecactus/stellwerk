import { expect, test } from '@playwright/test';
import { SESSION, api } from './helpers';

test.use({ storageState: SESSION.admin });

// The administrator is shared by all tests, so the language is set back whatever happens.
test.afterEach(async ({ page }) => {
  await api(page.request, 'PATCH', '/api/me', { locale: null });
});

test('the application speaks German after the language is changed', async ({ page }) => {
  await page.goto('/profile');
  await page.getByLabel('Language').selectOption({ label: 'Deutsch' });
  // The page has a second card with a button of the same name, for the deputy.
  await page.getByRole('button', { name: 'Save', exact: true }).first().click();

  await expect(page.getByRole('heading', { name: 'Profil', level: 1 })).toBeVisible();
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Meine Arbeit' })).toBeVisible();

  // Also on a page that is fetched when it is opened, and after a reload.
  await page.goto('/kpis');
  await expect(page.getByRole('heading', { name: 'Kennzahlen', level: 1 })).toBeVisible();
  await page.goto('/m/risks');
  await expect(page.getByRole('heading', { name: 'Risiken', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Neu', exact: true })).toBeVisible();
});
