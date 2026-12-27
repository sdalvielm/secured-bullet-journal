import { expect, test } from '@playwright/test';

const PW = 'correct horse battery staple';
const uniq = () => `e2e-off-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'offline/sync scenarios run once (desktop)');
});

async function createVault(page, name) {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Create new' }).click();
  await page.getByRole('textbox', { name: 'Vault name' }).fill(name);
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.getByLabel('Confirm password').fill(PW);
  await page.getByRole('button', { name: 'Create & unlock' }).click();
  await expect(page.locator('.topbar .title')).toHaveText(name);
}

async function unlock(page, name) {
  await page.getByRole('textbox', { name: 'Vault name' }).fill(name);
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.locator('.topbar .title')).toHaveText(name);
}

async function quickAdd(page, text) {
  const input = page.getByTestId('quickadd').first();
  await input.fill(text);
  await input.press('Enter');
  await expect(input).toHaveValue('');
}

async function waitForServiceWorker(page) {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  // reload so the page is controlled by the SW (precache complete)
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
}

const status = (page) => page.getByTestId('sync-status');

test('works fully offline: reload, unlock, edit, then syncs when back online', async ({ page, context }) => {
  const name = uniq();
  await createVault(page, name);
  await quickAdd(page, 'Created online');
  await expect(status(page)).toHaveAccessibleName(/Synced/);
  await waitForServiceWorker(page);

  await context.setOffline(true);
  await page.reload(); // app shell served by the service worker
  await unlock(page, name);
  await expect(page.getByTestId('todo')).toContainText('Created online');

  await quickAdd(page, 'Added while offline #offline');
  await expect(status(page)).toHaveAccessibleName(/Saved locally · offline/);

  // survives a reload while still offline (persisted encrypted in IndexedDB)
  await page.reload();
  await unlock(page, name);
  await expect(page.getByTestId('todo')).toHaveCount(2);

  await context.setOffline(false);
  await expect(status(page)).toHaveAccessibleName(/Synced/, { timeout: 20_000 });

  // a fresh browser profile (new device) downloads the synced data
  const fresh = await context.browser().newContext();
  const p2 = await fresh.newPage();
  await p2.goto('/');
  await unlock(p2, name);
  await expect(p2.getByTestId('todo')).toHaveCount(2);
  await expect(p2.getByTestId('todo').filter({ hasText: 'Added while offline' })).toContainText('#offline');
  await fresh.close();
});

test('two devices edit offline, then merge without losing changes', async ({ browser }) => {
  const name = uniq();
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();

  await createVault(a, name);
  await quickAdd(a, 'Shared task');
  await expect(status(a)).toHaveAccessibleName(/Synced/);

  await b.goto('/');
  await unlock(b, name);
  await expect(b.getByTestId('todo')).toHaveCount(1);

  await ctxA.setOffline(true);
  await ctxB.setOffline(true);
  await quickAdd(a, 'From device A');
  await quickAdd(b, 'From device B');
  // B completes the shared task while offline
  await b.getByTestId('todo').filter({ hasText: 'Shared task' }).getByRole('checkbox').click();

  await ctxA.setOffline(false);
  await expect(status(a)).toHaveAccessibleName(/Synced/, { timeout: 20_000 });
  await ctxB.setOffline(false);
  await expect(status(b)).toHaveAccessibleName(/Synced/, { timeout: 20_000 });
  await status(a).click(); // sync now → pull B's merge
  await expect(status(a)).toHaveAccessibleName(/Synced/);

  for (const p of [a, b]) {
    await expect(p.getByTestId('todo')).toHaveText([/From device A|From device B/, /From device A|From device B/]);
  }
  // the shared task is completed on both
  await a.getByTestId('filter-toggle').click();
  await a.getByTestId('filter-panel').getByRole('radio', { name: 'Done' }).click();
  await expect(a.getByTestId('todo')).toHaveText([/Shared task/]);

  await ctxA.close();
  await ctxB.close();
});
