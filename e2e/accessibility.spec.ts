import AxeBuilder from '@axe-core/playwright';
import { type Page, expect, test } from '@playwright/test';
import { SESSION, api } from './helpers';

/** What axe rates as serious or critical on the page as it stands, one line per rule with the elements it names. */
async function seriousFindings(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id} (${v.impact}): ${v.help}\n${v.nodes.map((n) => `    ${n.target.join(' ')}`).join('\n')}`);
}

test.describe('without a session', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('the sign-in page has no serious accessibility finding', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByLabel('Email')).toBeVisible();
    expect(await seriousFindings(page)).toEqual([]);
  });
});

test.describe('signed in', () => {
  test.use({ storageState: SESSION.admin });

  test('the dashboard has no serious accessibility finding', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Needs attention' })).toBeVisible();
    expect(await seriousFindings(page)).toEqual([]);
  });

  test('a record page has no serious accessibility finding', async ({ page }) => {
    // A risk of the example data: it has links, a matrix, comments and the cards most records show.
    const risks = await api<{ items: { id: string; title: string }[] }>(
      page.request,
      'GET',
      '/api/records/risks?limit=1',
    );
    await page.goto(`/m/risks/${risks.items[0].id}`);
    await expect(page.getByRole('heading', { name: risks.items[0].title, level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Links' })).toBeVisible();
    expect(await seriousFindings(page)).toEqual([]);
  });
});
