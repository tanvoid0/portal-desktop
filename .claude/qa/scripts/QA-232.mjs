// Repro/verify for QA-232 + QA-233: System page top processes ranking and core legend.
// Usage: node .claude/qa/scripts/QA-232.mjs [shotPrefix]
import { open } from './app.mjs';
const prefix = process.argv[2] ?? 'QA-232-after';
const app = await open('system');
const { page } = app;
await page.waitForTimeout(4000);
const heading = page.getByRole('heading', { name: /Top processes/ });
console.log('heading:', await heading.allInnerTexts());
const table = page.locator('table').filter({ has: page.getByRole('button', { name: /Memory/ }) }).first();
await table.scrollIntoViewIfNeeded();
const rows = async () => (await table.locator('tbody tr').allInnerTexts()).map((r) => r.replace(/\s+/g, ' '));
console.log('default rows:', await rows());
console.log('sort attrs:', await table.locator('th').evaluateAll((t) => t.map((x) => x.textContent.trim() + '=' + x.getAttribute('aria-sort'))));
console.log('shot', await app.shot(`${prefix}-top-processes-cpu`));
await table.getByRole('button', { name: /Memory/ }).click();
await page.waitForTimeout(500);
console.log('heading after Memory:', await heading.allInnerTexts());
console.log('memory rows:', await rows());
console.log('sort attrs:', await table.locator('th').evaluateAll((t) => t.map((x) => x.textContent.trim() + '=' + x.getAttribute('aria-sort'))));
console.log('shot', await app.shot(`${prefix}-top-processes-memory`));
await table.getByRole('button', { name: /CPU/ }).click();
await page.waitForTimeout(500);
console.log('heading after CPU:', await heading.allInnerTexts());
console.log('cpu rows:', await rows());
await app.done();
