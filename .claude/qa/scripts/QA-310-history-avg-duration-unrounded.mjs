// QA-310: the History panel's "Avg: ..." badge prints an unrounded float (e.g. 158.66666666666666ms).
//   CDP_PORT=9223 node .claude/qa/scripts/QA-310-history-avg-duration-unrounded.mjs   (dev instance 2)
import { open, run, ensurePanel } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
await ensurePanel(page, true);
let avg = '';
for (const c of ['Start-Sleep -Milliseconds 200', 'echo qa-310-a', 'echo qa-310-b']) { await run(page, c, 2500); avg = await page.locator('.command-history:visible').getByText(/Avg:/).innerText().catch(() => ''); if (/\.\d{3,}/.test(avg)) break; }
console.log('badge:', JSON.stringify(avg));
console.log(/\.\d{3,}/.test(avg) ? 'BUG: unrounded average' : 'ok');
console.log('shot', await app.shot(/\.\d{3,}/.test(avg) ? 'QA-310-before-history-avg-unrounded' : 'QA-310-after-history-avg-rounded'));
await app.done();
