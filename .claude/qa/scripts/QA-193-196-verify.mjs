// Verify QA-193/194/195/196 on /projects/sync with a FAKE saved report (localStorage only).
// Env: QA_DIR (folder holding one/ and two/), QA_ID1, QA_ID2 (ids of two QA projects).
// No sync runs, no Sync button is pressed, the coder prompt is never sent. QA_DIR = folder holding one/ two/.
import { open } from './app.mjs';

const base = process.env.QA_DIR.replace(/\//g, '\\');
const step = (s, status, detail = null) => ({ step: s, status, detail });
const proj = (id, name, path, steps) => ({ id, name, path, steps, ahead: 0, behind: 0, dirty: 0, untracked: 0 });
const diverged = [step('fetch', 'ok'), step('pull', 'attention', 'diverged (2 ahead, 3 behind)'), step('push', 'skipped'), step('mark', 'ok')];
const failed = [step('fetch', 'failed', "fatal: unable to access 'https://example.invalid/a-very-long-organisation-name/a-very-long-repository-name-without-breaks.git/': Could not resolve host"), step('pull', 'skipped'), step('push', 'skipped'), step('mark', 'ok')];
const LONG = 'QA_a_very_long_unbroken_project_name_that_keeps_going_and_going_and_going_forever_and_ever_and_ever';
const report = (projects) => ({ projects, envNote: null, snapshot: step('snapshot', 'skipped', 'no snapshot password'), cancelled: false, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString() });

const app = await open('projects');
const { page } = app;
const ls = await page.evaluate(() => ({ ...localStorage }));
const load = async (projects) => {
  await page.evaluate((r) => localStorage.setItem('portal.syncAll.report', JSON.stringify(r)), report(projects));
  await page.goto(new URL('/projects/sync', page.url()).href);
  await page.getByText('QA').first().waitFor({ timeout: 15000 });
  await page.waitForTimeout(1000);
};
const state = () => page.evaluate(() => [...document.querySelectorAll('[aria-label="Filter projects"] button')].map((b) => `${b.textContent.trim()}=${b.getAttribute('data-state')}`));
try {
  await page.setViewportSize({ width: 1024, height: 600 });
  await page.evaluate(() => localStorage.removeItem('portal.syncAll.autoReview'));
  await load([proj(Number(process.env.QA_ID1), 'QA diverged repo', `${base}\\one`, diverged), proj(Number(process.env.QA_ID2), LONG, `${base}\\two`, failed)]);

  // QA-194: nothing may stick out sideways, every row button stays on screen
  const over = await page.evaluate(() => [...document.querySelectorAll('li')].filter((li) => li.textContent.includes('QA')).map((li) => ({ sw: li.scrollWidth, cw: li.clientWidth, right: Math.max(...[...li.querySelectorAll('button')].map((b) => b.getBoundingClientRect().right)), vw: innerWidth })));
  console.log('QA-194 rows', JSON.stringify(over));
  console.log(await app.shot('QA-194-after-sync-long-name'));

  // QA-196: clicking the active filter keeps it
  console.log('QA-196 before', await state());
  await page.locator('[aria-label="Filter projects"] button').filter({ hasText: 'Needs attention' }).click();
  await page.waitForTimeout(300);
  console.log('QA-196 after clicking active', await state());
  console.log(await app.shot('QA-196-after-filter-stays-selected'));

  // QA-193: shared parent that is not a project becomes the coder workspace
  await page.getByRole('button', { name: /Open all in Coder/ }).click();
  await page.waitForTimeout(5000);
  console.log('QA-193 url', page.url());
  console.log('QA-193 expected', base, '| last workspace', await page.evaluate(() => localStorage.getItem('portal-coder-last-workspace')));
  console.log(await app.shot('QA-193-after-coder-shared-parent'));
  const box = page.getByPlaceholder(/Ask the coder/i);
  if (await box.count()) {
    console.log('QA-193 composer starts:', (await box.inputValue()).slice(0, 120).replace(/\n/g, ' / '));
    await box.fill('');
  }

  // QA-195: no shared parent -> toast must be on top
  await load([proj(Number(process.env.QA_ID1), 'QA diverged repo', `${base}\\one`, diverged), proj(Number(process.env.QA_ID2), 'QA other drive repo', 'E:\\QA fixtures\\three', diverged)]);
  await page.getByRole('button', { name: /Open all in Coder/ }).click();
  const t = page.getByText('These projects share no parent folder', { exact: false });
  await t.first().waitFor({ timeout: 5000 });
  await page.waitForTimeout(500);
  console.log('QA-195 toast', JSON.stringify(await t.first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    let n = el, z = '';
    while (n && !z) { const v = getComputedStyle(n).zIndex; if (v !== 'auto') z = v; n = n.parentElement; }
    return { onTop: el.contains(top) || !!top?.contains(el), zIndex: z, text: el.textContent };
  })), 'url', page.url());
  console.log(await app.shot('QA-195-after-no-parent-toast'));
} finally {
  await page.evaluate((s) => { localStorage.clear(); for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }, ls);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(new URL('/', page.url()).href);
  await app.done();
}
