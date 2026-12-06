// QA-325: in the Tasks List view the per-row status-toggle button has no accessible name (Kanban's has "Toggle task status").
//   CDP_PORT=9223 node .claude/qa/scripts/QA-325.mjs   (read-only)
import { open } from './app.mjs';
const app = await open('tasks?view=list');
const { page } = app;
await page.waitForTimeout(3000);
const unnamed = await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.offsetParent && !b.getAttribute('aria-label') && !b.getAttribute('aria-labelledby') && !b.getAttribute('title') && !(b.innerText || '').trim()).map((b) => b.className.split(' ').slice(0, 6).join(' ') + ' | svg=' + !!b.querySelector('svg')));
console.log(`visible buttons with no aria-label, title or text: ${unnamed.length}`);
unnamed.slice(0, 4).forEach((u) => console.log('  ', u));
const rows = await page.getByRole('button', { name: 'Toggle task status' }).count();
console.log(`buttons named "Toggle task status" in List view: ${rows}`);
console.log('shot', await app.shot('QA-325-before-list-view-status-toggle-unnamed'));
await app.done();
process.exitCode = unnamed.length > 0 && rows === 0 ? 1 : 0;
console.log(process.exitCode ? 'BUG: the List view status toggles are unnamed icon buttons' : 'OK');
