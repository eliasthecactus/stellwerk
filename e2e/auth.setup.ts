import { randomUUID } from 'node:crypto';
import { test as setup } from '@playwright/test';
import { ADMIN, SECOND, SESSION, api, signIn } from './helpers';

// Sign-in is limited to ten attempts in five minutes, so the tests do not sign in each time: both users sign in
// here, once, and every test starts with one of the two sessions.
setup('the administrator and a second person sign in', async ({ playwright, baseURL }) => {
  const admin = await playwright.request.newContext({ baseURL, ignoreHTTPSErrors: true });
  await signIn(admin, ADMIN.email, ADMIN.password);
  await admin.storageState({ path: SESSION.admin });

  // A password nobody needs to know: it is used once, below.
  const password = randomUUID();
  const roles = await api<{ id: string; name: string }[]>(admin, 'GET', '/api/admin/roles');
  const administrator = roles.find((r) => r.name === 'Administrator');
  if (!administrator) throw new Error('The test server has no Administrator role');
  await api(admin, 'POST', '/api/admin/users', { ...SECOND, password, roleIds: [administrator.id] });

  const second = await playwright.request.newContext({ baseURL, ignoreHTTPSErrors: true });
  await signIn(second, SECOND.email, password);
  await second.storageState({ path: SESSION.second });

  await admin.dispose();
  await second.dispose();
});
