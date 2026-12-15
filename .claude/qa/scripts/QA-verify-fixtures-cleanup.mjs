// Cleanup for the QA-202/203/204/207/231/208 verification: deletes only MY runs (project "QA Verify Runs", folders qa-verify-gone-*,
// the "in sub" run) and the "QA Verify ..." projects. Never touches other runs or projects.
//   node .claude/qa/scripts/QA-verify-fixtures-cleanup.mjs
import { open } from './app.mjs';
const app = await open('pipeline-runs');
const { page } = app;
await page.locator('main h1').first().waitFor({ timeout: 45000 });
await page.waitForTimeout(2500);
const mine = (page) => page.locator('main button').filter({ hasText: /QA Verify Runs|qa-verify-gone-|console\.log\('in sub'\)/ });
let n = 0;
for (let guard = 0; guard < 30 && (await mine(page).count()) > 0; guard++) {
  await mine(page).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const dlg = page.getByRole('alertdialog').first();
  if (await dlg.waitFor({ timeout: 1500 }).then(() => true).catch(() => false)) {
    await dlg.getByRole('button', { name: /^(Delete|Confirm|Continue)/ }).last().click();
  }
  await page.waitForTimeout(900);
  n++;
}
console.log('runs deleted:', n, '| mine left:', await mine(page).count());
console.log('rows left:', (await page.locator('main').innerText()).split('\n').map((s) => s.trim()).filter(Boolean).join(' | ').slice(150, 500));
const rpc = (cmd, args = {}) => page.evaluate(async ([c, a]) => { const r = await fetch('/rpc/' + c, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(a) }); return r.ok ? await r.json() : 'ERR ' + r.status; }, [cmd, args]);
const left = (await rpc('get_all_projects')).filter((p) => /^QA Verify /.test(p.name));
console.log('QA Verify projects still registered:', left.map((p) => `${p.id}:${p.name}`).join(', ') || 'none');
await app.done();
