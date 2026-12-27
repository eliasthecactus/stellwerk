import { expect, test } from '@playwright/test';
import { SESSION } from './helpers';

test.use({ storageState: SESSION.admin });

test('a page that fails to render shows a card and leaves the rest standing', async ({ page }) => {
  // The list of KPIs gets an answer of a shape it does not expect.
  await page.route('**/api/kpis', (route) => route.fulfill({ json: { broken: true } }));
  await page.goto('/kpis');

  const card = page.getByRole('alert');
  await expect(card).toContainText('Something went wrong');
  await expect(page.getByRole('navigation').getByRole('link', { name: 'My work' })).toBeVisible();

  // Leaving the page clears the card.
  await card.getByRole('link', { name: 'Go to the dashboard' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
  await expect(card).toBeHidden();
});

test('a tab from before an update is told to reload', async ({ page }) => {
  // After an update the files of the pages have new names, and the old ones are gone from the server.
  await page.route(/\/assets\/RecycleBin-[^/]+\.js$/, (route) =>
    route.fulfill({ status: 404, json: { error: 'Not found' } }),
  );
  await page.goto('/work');
  await page.getByRole('banner').getByRole('button', { name: 'Administrator' }).waitFor();
  await page.evaluate(() => {
    history.pushState({}, '', '/recycle-bin');
    dispatchEvent(new PopStateEvent('popstate'));
  });

  const card = page.getByRole('alert');
  await expect(card).toContainText('A new version was installed');
  await expect(card.getByRole('button', { name: 'Reload the page' })).toBeVisible();
  await expect(page.getByRole('navigation').getByRole('link', { name: 'My work' })).toBeVisible();

  // With the files of the new version there, the reload opens the page.
  await page.unroute(/\/assets\/RecycleBin-[^/]+\.js$/);
  await card.getByRole('button', { name: 'Reload the page' }).click();
  await expect(page.getByRole('heading', { name: 'Recycle bin', level: 1 })).toBeVisible();
});
