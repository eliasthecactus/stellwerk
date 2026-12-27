import { expect, test } from '@playwright/test';
import { SESSION } from './helpers';

test.use({ storageState: SESSION.admin });

test('a navigation section that was closed stays closed', async ({ page }) => {
  await page.goto('/m/risks');
  const nav = page.getByRole('navigation');
  // A closed section shows the number of its entries after its name.
  const risk = nav.getByRole('button', { name: /^Risk( \d+)?$/ });
  const governance = nav.getByRole('button', { name: /^Governance( \d+)?$/ });

  // The section of the page that is open is open without anybody asking.
  await expect(risk).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.getByRole('link', { name: 'Risks', exact: true })).toBeVisible();

  await risk.click();
  await expect(risk).toHaveAttribute('aria-expanded', 'false');
  await expect(nav.getByRole('link', { name: 'Risks', exact: true })).toBeHidden();

  // 0.36.1: opening another section brought the closed one back.
  await governance.click();
  await expect(governance).toHaveAttribute('aria-expanded', 'true');
  await expect(risk).toHaveAttribute('aria-expanded', 'false');

  // What was opened by hand is kept in this browser, across a reload and on another page.
  await page.goto('/work');
  await expect(governance).toHaveAttribute('aria-expanded', 'true');
  await expect(risk).toHaveAttribute('aria-expanded', 'false');

  await governance.click();
  await page.reload();
  await expect(governance).toHaveAttribute('aria-expanded', 'false');
});
