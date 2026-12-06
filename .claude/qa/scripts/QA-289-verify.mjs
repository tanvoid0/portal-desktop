// QA-289 verification (second tester pass): card checkbox path, Undo, List view, archived-only project, unchanged board.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-289-verify.mjs   (instance 2 only; one fixture task, deleted by exact id)
import { open } from './app.mjs';
import { rpc } from './qa-tasks-lib.mjs';

const title = `QA-289 verify ${Date.now()}`;
const fx = await rpc('create_task', { command: { title, description: 'QA-289 verify fixture', status: 'pending', priority: 'medium' } });
const id = fx.id;
console.log('fixture id', id, JSON.stringify(title));
let bad = 0;
const check = (ok, what) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); };
const statusOf = async () => (await rpc('get_task', { id })).status;
const body = (page) => page.locator('body').innerText();
const app = await open('tasks');
const { page } = app;
const shot = (n) => (process.env.NOSHOT ? Promise.resolve('(skipped)') : app.shot(n));
const toastCount = async () => (await body(page)).split('Moved to Archive').length - 1;
try {
  await page.waitForTimeout(2500);
  await page.getByPlaceholder('Search tasks...').fill(title);
  await page.waitForTimeout(900);

  // A. Kanban card checkbox cycles pending > in-progress > completed > cancelled; only the last one files it under Archive
  const toggle = () => page.getByRole('button', { name: 'Toggle task status' }).first();
  await toggle().click(); await page.waitForTimeout(1200);
  check((await statusOf()) === 'in-progress' && (await toastCount()) === 0, 'checkbox click 1: in-progress, no archive toast');
  await toggle().click(); await page.waitForTimeout(1200);
  check((await statusOf()) === 'completed' && (await toastCount()) === 0, 'checkbox click 2: completed (recent), no archive toast');
  await toggle().click(); await page.waitForTimeout(1500);
  check((await statusOf()) === 'cancelled', 'checkbox click 3: cancelled in the backend');
  let text = await body(page);
  check(/Moved to Archive/.test(text) && /Undo/.test(text), 'checkbox click 3 toasts "Moved to Archive" with Undo');
  check(/These tasks are in Archive/.test(text), 'board shows the Archive hint after the checkbox cancel');
  console.log('shot', await shot('QA-289-after-card-checkbox-cancel-toast'));
  await page.getByRole('button', { name: 'Undo' }).first().click(); await page.waitForTimeout(1800);
  check((await statusOf()) === 'completed', 'Undo after checkbox cancel restores the previous status (completed)');
  check(await page.getByText('QA-289 verify fixture', { exact: true }).first().isVisible(), 'card is back on the board after Undo');
  check((await toastCount()) <= 1 && !/These tasks are in Archive/.test(await body(page)), 'Undo raised no second archive toast, no archive hint left');

  // B. List view: same toggle, no label on the button (looked at below)
  await page.locator('button.h-8.px-3', { hasText: 'List' }).click(); await page.waitForTimeout(1000);
  const rowBtns = page.locator('button.h-8.w-8.p-0');
  const n = await rowBtns.count();
  const names = await rowBtns.evaluateAll((bs) => bs.map((b) => `${b.getAttribute('aria-label') ?? ''}|${b.getAttribute('title') ?? ''}`));
  console.log('list view row buttons (aria-label|title):', JSON.stringify(names));
  await rowBtns.last().click(); await page.waitForTimeout(1500); // completed -> cancelled
  check((await statusOf()) === 'cancelled', 'List view toggle: completed -> cancelled');
  text = await body(page);
  check(/Moved to Archive/.test(text) && /Undo/.test(text), 'List view toggle toasts "Moved to Archive" with Undo');
  check(/These tasks are in Archive/.test(text), 'List view shows the Archive hint');
  console.log('shot', await shot('QA-289-after-list-view-cancel-toast'));

  // C. Show in Archive from the hint, Restore (unchanged: back to To Do)
  await page.getByRole('button', { name: 'Show in Archive' }).click(); await page.waitForTimeout(1200);
  check(page.url().includes('view=archive'), 'Show in Archive opens the Archive view');
  const restore = page.locator('section', { hasText: title }).getByRole('button', { name: /Restore/ }).first();
  if (await restore.count()) { await restore.click(); await page.waitForTimeout(1500); check((await statusOf()) === 'pending', 'Restore returns the task to To Do (unchanged behaviour)'); }
  else check(false, 'no Restore button for the fixture in Archive');

  // D. Archived-only project: Show in Archive keeps the project in the URL
  await page.getByPlaceholder('Search tasks...').fill('');
  await page.goto(new URL('/tasks?project=12&view=board', page.url()).href); await page.waitForTimeout(2500);
  text = await body(page);
  check(/These tasks are in Archive/.test(text), 'pocket_portal (only archived tasks) shows the Archive hint');
  await page.getByRole('button', { name: 'Show in Archive' }).click(); await page.waitForTimeout(1200);
  check(page.url().includes('project=12') && page.url().includes('view=archive'), `Show in Archive keeps the project (${page.url()})`);
  check(/November 2026/.test(await body(page)) && (await page.getByRole('button', { name: /Restore/ }).count()) > 0, 'archive list for that project lists its archived tasks with Restore');

  // E. The board is otherwise unchanged
  await page.goto(new URL('/tasks', page.url()).href); await page.waitForTimeout(2500);
  text = await body(page);
  check(!/These tasks are in Archive/.test(text) && /To Do/.test(text) && /In Progress/.test(text) && /Completed/.test(text), 'All projects: normal board with its columns, no Archive hint');
  await page.getByPlaceholder('Search tasks...').fill('zzzz-no-such-task-xyz'); await page.waitForTimeout(900);
  text = await body(page);
  check(/No matching tasks/.test(text) && !/These tasks are in Archive/.test(text), 'a search with no hits still says "No matching tasks"');
  await page.getByPlaceholder('Search tasks...').fill('');
  await page.waitForTimeout(500);
  console.log('shot', await shot('QA-289-after-board-unchanged'));
} finally {
  await rpc('delete_task', { id }).then(() => console.log('deleted fixture', id), (e) => console.log('could not delete fixture', id, String(e).slice(0, 200)));
  await app.done();
}
console.log(bad ? `BUG: ${bad} check(s) failed` : 'OK');
process.exitCode = bad ? 1 : 0;
