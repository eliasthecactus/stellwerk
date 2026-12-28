import { expect, test } from '@playwright/test';
import { SESSION, createRecord, unique } from './helpers';

test.use({ storageState: SESSION.admin });

test('a policy is published once a second person approves it', async ({ page, browser }) => {
  const policy = await createRecord(page.request, 'policies', unique('Clean desk policy'), {
    doc_type: 'policy',
    content: 'Nothing confidential stays on a desk overnight.',
  });

  // The author submits the draft.
  await page.goto(`/m/policies/${policy.id}`);
  const control = page.getByRole('main');
  await expect(control).toContainText('Not published yet.');
  await page.getByRole('button', { name: 'Submit for review' }).click();
  const submit = page.getByRole('dialog');
  await submit.getByLabel('What changed').fill('First version.');
  await submit.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(submit).toBeHidden();

  // Four eyes: the author cannot approve what they wrote.
  await expect(control).toContainText('is in review.');
  await expect(control).toContainText('Somebody other than the last author approves this version.');
  await expect(page.getByRole('button', { name: 'Approve and publish' })).toBeHidden();

  // The second person approves it.
  const theirs = await browser.newContext({ storageState: SESSION.second });
  const second = await theirs.newPage();
  await second.goto(`/m/policies/${policy.id}`);
  await second.getByRole('button', { name: 'Approve and publish' }).click();
  const approve = second.getByRole('dialog');
  await approve.getByLabel('Version').fill('1.0');
  await approve.getByRole('button', { name: 'Approve and publish' }).click();
  await expect(approve).toBeHidden();
  await expect(second.getByRole('main')).toContainText('Version 1.0 is in force since');
  await theirs.close();

  // The author sees the published version, and who approved it.
  await page.reload();
  await expect(control).toContainText('Version 1.0 is in force since');
  await expect(control).toContainText('Petra Approver');
  await expect(page.getByRole('button', { name: 'Submit for review' })).toBeHidden();
});
