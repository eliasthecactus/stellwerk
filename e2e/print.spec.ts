import { expect, test } from '@playwright/test';
import { SESSION, api, createRecord, unique } from './helpers';

test.use({ storageState: SESSION.admin });

// The dialog of the browser cannot be opened in a test. What goes on paper is what the page shows for printing.
test('a plan is printed as a document, not as the page of the app', async ({ page }) => {
  const title = unique('Compromised account');
  const plan = await createRecord(page.request, 'bc_plans', title, {
    kind: 'playbook',
    steps: '### At once\n\n1. Lock the account\n2. End all sessions\n\n### Afterwards\n\n3. Look for forwarding rules',
  });
  await page.goto(`/m/bc_plans/${plan.id}`);
  await expect(page.getByRole('button', { name: 'Print' })).toBeVisible();
  const paper = page.locator('.document-print');
  await expect(paper).toBeHidden();

  await page.emulateMedia({ media: 'print' });
  await expect(paper).toBeVisible();
  await expect(page.getByRole('main')).toBeHidden();
  await expect(paper.getByRole('heading', { level: 1 })).toHaveText(title);
  await expect(paper).toContainText('Incident response playbook');
  await expect(paper).toContainText('Draft, not approved');
  await expect(paper).toContainText(plan.ref);
  // Empty fields are left out, and the numbers go on after the second heading.
  await expect(paper).not.toContainText('Roles and contacts');
  await expect(paper.locator('ol').nth(1)).toHaveAttribute('start', '3');
});

test('an earlier version is printed from its dialog, and says that it is not the one in force', async ({ page }) => {
  const title = unique('Backup policy');
  const policy = await createRecord(page.request, 'policies', title, { doc_type: 'policy', content: 'Every night.' });
  const document = `/api/records/policies/${policy.id}/document`;
  await api(page.request, 'PUT', '/api/admin/settings', { documents: { selfApproval: true } });
  try {
    await api(page.request, 'POST', `${document}/submit`, {});
    await api(page.request, 'POST', `${document}/approve`, { version: '1.0', major: true });
    await api(page.request, 'POST', `${document}/revise`, {});
    await api(page.request, 'PATCH', `/api/records/policies/${policy.id}`, { data: { content: 'Every hour.' } });
    await api(page.request, 'POST', `${document}/submit`, {});
    await api(page.request, 'POST', `${document}/approve`, { version: '1.1', major: false });
  } finally {
    await api(page.request, 'PUT', '/api/admin/settings', { documents: { selfApproval: false } });
  }
  await page.goto(`/m/policies/${policy.id}`);
  const paper = page.locator('.document-print');
  await expect(paper).toContainText('Every hour.');
  await expect(paper).not.toContainText('Superseded');

  await page.getByRole('button', { name: /^1\.0/ }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Print' })).toBeEnabled();
  await page.emulateMedia({ media: 'print' });
  await expect(paper).toHaveCount(1);
  await expect(paper).toContainText('Every night.');
  await expect(paper).toContainText('Superseded. A newer version is in force.');
  await expect(page.getByRole('dialog')).toBeHidden();
});
