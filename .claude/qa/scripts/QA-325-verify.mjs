// QA-325 verify: same probe as QA-325.mjs (shot names changed to -after-), plus the accessible name follows the status,
// the subtask row, the Kanban view and /github/issues. Throwaway instance 2 only; presses only the QA 325 fixture's toggle.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-325-verify.mjs
import { open } from './app.mjs';
const app = await open('tasks?view=list');
const { page } = app;
let bad = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) bad++; };
await page.waitForTimeout(3000);
const unnamedProbe = () => page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.offsetParent && !b.getAttribute('aria-label') && !b.getAttribute('aria-labelledby') && !b.getAttribute('title') && !(b.innerText || '').trim()).map((b) => b.className.split(' ').slice(0, 6).join(' ') + ' | svg=' + !!b.querySelector('svg')));
// ---- the original QA-325.mjs probe, verbatim logic
const unnamed = await unnamedProbe();
console.log(`visible buttons with no aria-label, title or text: ${unnamed.length}`);
unnamed.slice(0, 4).forEach((u) => console.log('  ', u));
const rows = await page.getByRole('button', { name: 'Toggle task status' }).count();
console.log(`buttons named "Toggle task status" in List view: ${rows}`);
check(unnamed.length === 0, 'List view: 0 unnamed buttons');
check(rows > 0, `List view: "Toggle task status" count non-zero (${rows})`);
console.log('shot', await app.shot('QA-325-after-list-view-status-toggle-named'));
// ---- sample of the names
const names = await page.getByRole('button', { name: 'Toggle task status' }).evaluateAll((bs) => bs.slice(0, 6).map((b) => `${b.getAttribute('aria-label')} | title=${b.getAttribute('title')}`));
console.log('sample names:\n  ' + names.join('\n  '));
const allHaveTitle = await page.getByRole('button', { name: 'Toggle task status' }).evaluateAll((bs) => bs.every((b) => b.getAttribute('title') === b.getAttribute('aria-label')));
check(allHaveTitle, 'every toggle has a title equal to its aria-label');

// ---- status cycling on the fixture
const label = (t, s) => `Toggle task status: ${t} (${s})`;
const toggle = (t, s) => page.getByRole('button', { name: label(t, s), exact: true });
const T = 'QA 325 parent task';
console.log('fixture toggle count (To Do):', await toggle(T, 'To Do').count());
check((await toggle(T, 'To Do').count()) === 1, 'fixture task has its toggle named with title and "To Do"');
for (const [from, to] of [['To Do', 'In Progress'], ['In Progress', 'Completed']]) {
  await toggle(T, from).click();
  await page.waitForTimeout(1500);
  const n = await toggle(T, to).count();
  const old = await toggle(T, from).count();
  console.log(`pressed at ${from}: now "${to}" x${n}, old name x${old}`);
  check(n === 1 && old === 0, `name follows status: ${from} -> ${to}`);
}
console.log('shot', await app.shot('QA-325-after-list-view-status-name-follows-status'));
// subtask row: expand parent if collapsed
const childBtn = page.getByRole('button', { name: /Toggle task status: QA 325 child subtask/ });
console.log('child toggle visible without expanding:', await childBtn.count());
if (!(await childBtn.count())) {
  const expand = page.locator('div').filter({ hasText: /^QA 325 parent task/ }).getByRole('button', { name: /expand|show subtasks|toggle subtasks/i }).first();
  if (await expand.count()) { await expand.click(); await page.waitForTimeout(1000); }
  console.log('child toggle after expand:', await childBtn.count());
}
if (await childBtn.count()) {
  const lab = await childBtn.first().getAttribute('aria-label');
  console.log('child label:', lab);
  check(lab === label('QA 325 child subtask', 'To Do'), 'subtask row toggle is named too');
  check((await unnamedProbe()).length === 0, 'still 0 unnamed buttons with subtask row visible');
  console.log('shot', await app.shot('QA-325-after-list-view-subtask-toggle-named'));
} else console.log('NOTE: subtask row not reachable in the List view in this state (reported, not failed)');

// ---- Kanban view unchanged
await page.goto(new URL('/tasks?view=kanban', page.url()).href);
await page.waitForTimeout(3500);
console.log('Kanban "Toggle task status" count:', await page.getByRole('button', { name: 'Toggle task status', exact: true }).count());
// ---- /github/issues (same TaskList)
await page.goto(new URL('/github/issues', page.url()).href);
await page.waitForTimeout(4000);
const gi = await unnamedProbe();
console.log('/github/issues unnamed buttons:', gi.length, gi.slice(0, 3));
console.log('/github/issues "Toggle task status" count:', await page.getByRole('button', { name: 'Toggle task status' }).count());
console.log('shot', await app.shot('QA-325-after-github-issues'));
check(gi.length === 0, '/github/issues: 0 unnamed buttons');
await app.done();
process.exitCode = bad ? 1 : 0;
console.log(bad ? `${bad} FAILED` : 'ALL PASS');
