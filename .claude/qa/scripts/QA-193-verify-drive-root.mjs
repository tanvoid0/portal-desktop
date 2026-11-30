// QA-193 extra: repos sharing only a drive root must be refused. Fake saved report, nothing runs.
import { open } from './app.mjs';
const app = await open('projects');
const { page } = app;
const ls = await page.evaluate(() => ({ ...localStorage }));
const s = (step, status, detail = null) => ({ step, status, detail });
const row = (id, path) => ({ id, name: `QA root ${id}`, path, steps: [s('pull', 'attention', 'diverged')], ahead: 0, behind: 0, dirty: 0, untracked: 0 });
const B = String.fromCharCode(92);
const report = { projects: [row(2, ['D:', 'QA a', 'x'].join(B)), row(3, ['D:', 'QA b', 'y'].join(B))], envNote: null, snapshot: s('snapshot', 'skipped'), cancelled: false, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString() };
try {
  await page.evaluate((r) => localStorage.setItem('portal.syncAll.report', JSON.stringify(r)), report);
  await page.goto(new URL('/projects/sync', page.url()).href);
  await page.getByRole('button', { name: /Open all in Coder/ }).click({ timeout: 15000 });
  await page.waitForTimeout(1500);
  console.log('url', page.url(), '| toast', await page.getByText('share no parent folder').count());
} finally {
  await page.evaluate((v) => { localStorage.clear(); for (const [k, x] of Object.entries(v)) localStorage.setItem(k, x); }, ls);
  await page.goto(new URL('/', page.url()).href);
  await app.done();
}
