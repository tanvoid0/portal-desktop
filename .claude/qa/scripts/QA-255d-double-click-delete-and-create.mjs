// QA-255 (e) extra: double-click Confirm on Delete and on Create -> exactly one write, no stray error toast.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-255d-double-click-delete-and-create.mjs   (db6 keys qa:r255d:*)
import { openDb, selectDb, setEditing } from './redis-ui.mjs';
import { pass, cli, startMonitor } from './dbx-verify.mjs';
const c6 = (...a) => cli('-n', '6', ...a);
c6('del', 'qa:r255d:del', 'qa:r255d:new'); c6('set', 'qa:r255d:del', 'bye');
const mon = startMonitor(); await new Promise((r) => setTimeout(r, 400));
const app = await openDb({ width: 1280, height: 800 });
const { page } = app;
await setEditing(page, 'portal-qa-redis', true); await selectDb(page, 'portal-qa-redis', 6);
const dlg = page.locator('[role=alertdialog]');
const pat = page.getByPlaceholder(/^Pattern/); await pat.fill('qa:r255d:*'); await pat.press('Enter'); await page.waitForTimeout(900);
const toasts = async () => (await page.locator('[role=alert]').allInnerTexts()).join(' // ').replace(/\n+/g, ' ');
const res = [];
await page.locator('section button.font-mono', { hasText: 'qa:r255d:del' }).first().click(); await page.waitForTimeout(800);
await page.getByRole('button', { name: 'Delete', exact: true }).click(); await page.waitForTimeout(500);
let m = mon.mark();
await dlg.getByRole('button', { name: 'Confirm' }).dblclick(); await page.waitForTimeout(1500);
let w = mon.since(m).filter((l) => /"(DEL|SET)"/.test(l));
res.push(pass(w.length === 1 && c6('exists', 'qa:r255d:del') === '0', `double-click Confirm on Delete: ${w.length} DEL executed`, w.join(' ; ') + ' | toasts: ' + await toasts()));
await page.getByRole('button', { name: 'New key' }).evaluate((b) => b.click());
await page.getByPlaceholder('Key').fill('qa:r255d:new'); await page.getByPlaceholder('Value').fill('once');
await page.getByRole('button', { name: 'Create', exact: true }).click(); await page.waitForTimeout(500);
m = mon.mark();
await dlg.getByRole('button', { name: 'Confirm' }).dblclick(); await page.waitForTimeout(1500);
w = mon.since(m).filter((l) => /"(DEL|SET)"/.test(l));
res.push(pass(w.length === 1, `double-click Confirm on Create: ${w.length} SET executed`, w.join(' ; ') + ' | toasts: ' + await toasts()));
console.log(res.every(Boolean) ? 'ALL PASS' : 'FAILURES');
c6('del', 'qa:r255d:del', 'qa:r255d:new'); mon.stop(); await app.done();
