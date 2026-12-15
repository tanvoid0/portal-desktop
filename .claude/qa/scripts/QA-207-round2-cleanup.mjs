// Cleanup for round 2: deletes only projects named "QA V2 ..." from the Projects list (folders stay), then reports leftovers
// and any leftover terminal tab records for the shell fixtures.
//   node .claude/qa/scripts/QA-207-round2-cleanup.mjs
import { open } from './app.mjs';
const app = await open('projects');
const { page } = app;
await page.waitForTimeout(2500);
const rpc = (cmd, args = {}) => page.evaluate(async ([c, a]) => { const r = await fetch('/rpc/' + c, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(a) }); return r.ok ? await r.json() : null; }, [cmd, args]);
const mine = (await rpc('get_all_projects')).filter((p) => /^QA V2 /.test(p.name)).map((p) => p.name);
console.log('to delete:', mine.length);
for (const name of mine) {
  await page.getByPlaceholder('Search projects...').fill(name);
  await page.waitForTimeout(900);
  const row = page.getByText(name, { exact: true }).first();
  if (!(await row.count())) { console.log('not listed', name); continue; }
  await row.hover();
  await page.getByRole('button', { name: 'Actions for ' + name, exact: true }).click();
  await page.getByRole('menuitem', { name: /Delete/ }).click();
  const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog')).first();
  await dlg.waitFor({ timeout: 5000 });
  await dlg.getByRole('button', { name: /Delete from Portal/ }).click();
  await page.waitForTimeout(1500);
}
console.log('QA V2 projects left:', (await rpc('get_all_projects')).filter((p) => /^QA V2 /.test(p.name)).length, '| total projects:', (await rpc('get_all_projects')).length);
console.log('terminal tab records for shell fixtures:', await page.evaluate(() => (JSON.parse(localStorage.getItem('portal-terminal-state') ?? '{}').tabs ?? []).filter((t) => /shell-[ab]|QA V2/.test((t.workingDirectory ?? '') + (t.title ?? ''))).length));
await app.done();
