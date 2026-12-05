// QA-280: list the workspace rows in /ai/coder and check each folder appears once.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-280-rows.mjs
import { open } from './app.mjs';
const app = await open('ai/coder');
const { page } = app;
await page.waitForSelector('main textarea', { timeout: 45000 });
await page.waitForTimeout(4000);
const rows = await page.evaluate(() => {
  // workspace rows: folder icon + name; collect the text of every row button under the WORKSPACES heading
  const all = [...document.querySelectorAll('main *')].filter((e) => e.children.length === 0 && /^[\w.@() -]+$/.test((e.textContent || '').trim()) && e.closest('[class*="workspace" i], li, [role="treeitem"], div'));
  return all.map((e) => e.textContent.trim());
});
const projs = await (await fetch('http://127.0.0.1:18422/rpc/get_all_projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json();
const byPath = new Map();
for (const p of projs) byPath.set(p.path, [...(byPath.get(p.path) ?? []), p.name]);
const dupPaths = [...byPath].filter(([, v]) => v.length > 1);
console.log('projects', projs.length, 'distinct paths', byPath.size, 'paths shared by >1 project', dupPaths.length);
for (const [p, v] of dupPaths.filter(([p]) => p)) {
  const shown = v.map((n) => rows.filter((r) => r === n).length);
  console.log(JSON.stringify(p), '->', v.map((n, i) => `${n}:${shown[i]}`).join(', '));
}
console.log('errors', app.errors.length);
await app.done();
