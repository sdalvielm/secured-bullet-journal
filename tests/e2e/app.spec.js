import { expect, test } from '@playwright/test';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const PW = 'correct horse battery staple';
const DATA_DIR = path.resolve('dev-data');
const uniq = () => `e2e-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/** Fail the test on CSP violations or uncaught errors. */
function watchConsole(page) {
  const problems = [];
  page.on('console', (m) => {
    const t = m.text();
    if (/Content Security Policy|Refused to/i.test(t)) problems.push(t);
  });
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  return problems;
}

async function createVault(page, name, password = PW) {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Create new' }).click();
  await page.getByRole('textbox', { name: 'Vault name' }).fill(name);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create & unlock' }).click();
  await expect(page.locator('.topbar .title')).toHaveText(name);
}

async function unlock(page, name, password = PW) {
  await page.getByRole('textbox', { name: 'Vault name' }).fill(name);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Unlock' }).click();
}

async function quickAdd(page, text) {
  const input = page.getByTestId('quickadd').first();
  await input.fill(text);
  await input.press('Enter');
  await expect(input).toHaveValue('');
}

const isMobile = (testInfo) => testInfo.project.name !== 'desktop';

async function openFilters(page) {
  await page.getByTestId('filter-toggle').click();
  await expect(page.getByTestId('filter-panel')).toBeVisible();
}
async function closeFilters(page, testInfo) {
  if (isMobile(testInfo)) await page.getByRole('button', { name: /^Show \d+ tasks$/ }).click();
  else await page.getByTestId('filter-toggle').click();
}

test('create vault, quick-add with priority/context/tags/due, edit, calendar', async ({ page }, testInfo) => {
  const problems = watchConsole(page);
  const name = uniq();
  await createVault(page, name);

  await quickAdd(page, 'Pay rent @home #bills !high due:today');
  await quickAdd(page, 'Write report @work #q1 #writing !med due:tomorrow');
  await quickAdd(page, 'Read a book #leisure');

  const rows = page.getByTestId('todo');
  await expect(rows).toHaveCount(3);
  const rent = rows.filter({ hasText: 'Pay rent' });
  await expect(rent).toContainText('Today');
  await expect(rent).toContainText('High');
  await expect(rent).toContainText('@home');
  await expect(rent).toContainText('#bills');
  // smart sort: due today, tomorrow, then undated
  await expect(rows.nth(0)).toContainText('Pay rent');
  await expect(rows.nth(2)).toContainText('Read a book');

  // edit via the editor
  await rows.filter({ hasText: 'Read a book' }).getByRole('button', { name: /^Edit/ }).click();
  const editor = page.getByTestId('editor');
  await expect(editor).toBeVisible();
  await editor.getByTestId('editor-title').fill('Read a novel');
  await editor.getByRole('radio', { name: 'Low' }).click();
  await editor.getByTestId('editor-context').fill('home');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toBeHidden();
  await expect(rows.filter({ hasText: 'Read a novel' })).toContainText('@home');

  // complete a task → hidden from the default "open" filter
  await rent.getByRole('checkbox').click();
  await expect(rows).toHaveCount(2);

  // calendar shows tomorrow's task
  if (isMobile(testInfo)) await page.getByRole('button', { name: 'Calendar' }).click();
  const tomorrow = new Date(Date.now() + 86_400_000);
  const ds = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
  const cell = page.locator(`[data-date="${ds}"]`);
  await expect(cell).toHaveAttribute('aria-label', /1 open task/);
  await cell.click();
  if (isMobile(testInfo)) {
    await expect(page.locator('.day-panel')).toContainText('Write report');
  } else {
    await expect(page.getByTestId('todo')).toHaveCount(1); // list filtered to that day
    await expect(page.getByTestId('todo')).toContainText('Write report');
  }

  expect(problems).toEqual([]);
});

test('filter by tag/context/priority, sort, saved view survives lock + unlock', async ({ page }, testInfo) => {
  const problems = watchConsole(page);
  const name = uniq();
  await createVault(page, name);
  await quickAdd(page, 'Alpha @work #a !low');
  await quickAdd(page, 'Bravo @home #b !high');
  await quickAdd(page, 'Charlie @work #a #b !med');
  const rows = page.getByTestId('todo');
  await expect(rows).toHaveCount(3);

  // clicking a tag chip in a row filters by it
  await rows.filter({ hasText: 'Bravo' }).getByRole('button', { name: '#b' }).click();
  await expect(rows).toHaveCount(2);
  await page.getByRole('button', { name: 'Clear all' }).click();
  await expect(rows).toHaveCount(3);

  await openFilters(page);
  const panel = page.getByTestId('filter-panel');
  await panel.getByRole('button', { name: '@work' }).click();
  await expect(rows).toHaveCount(2);
  await panel.getByTestId('sort-key').selectOption('priority');
  await expect(rows.nth(0)).toContainText('Charlie');
  await expect(rows.nth(1)).toContainText('Alpha');

  await panel.getByRole('button', { name: 'Save as view' }).click();
  await panel.getByLabel('View name').fill('Work by priority');
  await panel.getByRole('button', { name: 'Save', exact: true }).click();
  await closeFilters(page, testInfo);

  // reset filters, then lock + unlock and re-apply the saved view
  await page.getByRole('button', { name: 'Clear all' }).click();
  await expect(rows).toHaveCount(3);
  await page.getByTestId('lock').click();
  await unlock(page, name);
  await expect(rows).toHaveCount(3);
  await page.getByRole('tab', { name: 'Work by priority' }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Charlie');

  // group by priority
  await openFilters(page);
  await page.getByTestId('group-key').selectOption('priority');
  await closeFilters(page, testInfo);
  await expect(page.locator('.group-h')).toHaveText([/Medium priority/, /Low priority/]);

  expect(problems).toEqual([]);
});

test('wrong password is rejected; server stores only ciphertext', async ({ page }) => {
  const name = uniq();
  await createVault(page, name);
  const secret = 'Top secret ' + name;
  await quickAdd(page, secret);
  await expect(page.getByTestId('sync-status')).toHaveAccessibleName(/Synced/, { timeout: 20_000 });

  // nothing on the server contains the plaintext
  const files = (await readdir(DATA_DIR)).filter((f) => f.endsWith('.json'));
  for (const f of files) {
    const content = await readFile(path.join(DATA_DIR, f), 'utf8');
    expect(content).not.toContain(secret);
    expect(content).not.toContain(name);
  }

  await page.getByTestId('lock').click();
  await unlock(page, name, 'not the password');
  await expect(page.getByRole('alert')).toContainText(/Wrong/);
  await unlock(page, name);
  await expect(page.getByTestId('todo')).toContainText(secret);
});

test('responsive layout: bottom tabs on phones, two panes on desktop, no horizontal scroll', async ({ page }, testInfo) => {
  await createVault(page, uniq());
  await quickAdd(page, 'A task with a rather long title that should wrap nicely on small screens @context #tag-one #tag-two !high due:today');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  if (isMobile(testInfo)) {
    await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible();
    await expect(page.getByTestId('fab')).toBeVisible();
    await page.getByTestId('fab').click();
    const box = await page.getByTestId('editor').boundingBox();
    const vp = page.viewportSize();
    expect(box.width).toBeGreaterThanOrEqual(vp.width - 1); // full-screen sheet
  } else {
    await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Tasks' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Sections' })).toHaveCount(0);
    await page.locator('.topbar .title').click(); // move focus out of the quick-add input
    await page.keyboard.press('n');
    const box = await page.getByTestId('editor').boundingBox();
    expect(box.width).toBeLessThan(500); // side drawer
  }
});
