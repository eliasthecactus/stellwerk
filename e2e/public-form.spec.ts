import { expect, test } from '@playwright/test';
import { SESSION, createRecord, row, unique } from './helpers';

test.use({ storageState: SESSION.admin });

test('a supplier fills in, signs and submits a form without an account', async ({ page, browser }) => {
  // Without a contact address: the example data has a workflow that sends this form by itself to a new supplier that
  // has one, and this test wants the one request it makes by hand.
  const supplier = await createRecord(page.request, 'suppliers', unique('Alpenblick Hosting AG'), {
    contact_name: 'Jonas Meier',
  });

  await page.goto(`/m/suppliers/${supplier.id}`);
  await page.getByRole('button', { name: 'Send form' }).click();
  const send = page.getByRole('dialog');
  await send.getByLabel('Form').selectOption({ label: 'Supplier security questionnaire' });
  // The contact of the supplier is filled in.
  await expect(send.getByLabel('Recipient name')).toHaveValue('Jonas Meier');
  await send.getByLabel('Recipient email').fill('jonas@alpenblick.example');
  // No mail from a test: the link is taken from the dialog.
  const mail = send.getByRole('switch', { name: 'Send a copy of the link by mail' });
  await mail.click();
  await expect(mail).toHaveAttribute('aria-checked', 'false');
  await send.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(send.getByRole('heading', { name: 'Personal link' })).toBeVisible();
  const link = await send.getByRole('textbox').inputValue();
  await send.getByRole('button', { name: 'Close' }).last().click();

  // Somebody outside: another browser profile, no session.
  const outside = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const form = await outside.newPage();
  await form.goto(link);
  await expect(form.getByRole('heading', { name: 'Supplier security questionnaire', level: 1 })).toBeVisible();

  await form.getByLabel('Legal name of your company').fill('Alpenblick Hosting AG');
  await form.getByLabel('Email of your security contact').fill('security@alpenblick.example');
  for (const question of [
    'documented information security policy',
    'security awareness training',
    'multi-factor authentication enforced',
    'business continuity plans tested',
  ])
    await row(form, question).getByText('Yes', { exact: true }).click();
  await row(form, 'How is our data protected at rest?').getByText('Encrypted with keys you manage').click();
  await form.getByLabel('In which countries is our data stored and processed?').fill('Switzerland');
  await form.getByLabel('Within what time do you notify customers').selectOption({ label: '24 hours' });
  await form.getByLabel('Describe security incidents of the past 24 months').fill('none');

  // A signature drawn with the pointer. The box is below the fold, and the pointer only reaches what is on screen.
  const pad = form.getByLabel('Signature');
  await pad.scrollIntoViewIfNeeded();
  const box = (await pad.boundingBox())!;
  await form.mouse.move(box.x + 30, box.y + box.height / 2);
  await form.mouse.down();
  await form.mouse.move(box.x + 90, box.y + 20, { steps: 6 });
  await form.mouse.move(box.x + 150, box.y + box.height - 20, { steps: 6 });
  await form.mouse.move(box.x + 210, box.y + box.height / 2, { steps: 6 });
  await form.mouse.up();
  await form.getByRole('button', { name: 'Sign and submit' }).click();
  const thanks = form.getByText('Thank you. Your answers have been submitted.');
  await expect(thanks).toBeVisible();

  // The same link now shows what was sent, with the signature, and nothing to send a second time.
  await form.reload();
  await expect(thanks).toBeVisible();
  await expect(form.getByRole('img', { name: 'Signature' })).toBeVisible();
  await expect(form.getByText('Switzerland')).toBeVisible();
  await expect(form.getByRole('button', { name: 'Sign and submit' })).toBeHidden();
  await outside.close();

  // Back inside, the answers are on the supplier.
  await page.reload();
  const request = page.getByRole('main').getByRole('link', { name: /Supplier security questionnaire/ });
  await expect(request).toContainText('submitted');
  await request.click();
  await expect(page.getByRole('main')).toContainText('Switzerland');
  await expect(page.getByRole('main')).toContainText('Jonas Meier');
});
