// Removes the "QA run details*" fixture projects (and their runs) and the fixture folders.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-214-218-cleanup.mjs
import { rmSync } from 'node:fs';
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';
const app = await open('projects');
const call = (c, a) => app.page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [c, a]);
for (const p of (await call('get_all_projects')).filter((p) => /^QA run details( long path)?$/.test(p.name))) {
  console.log('delete', p.name, p.id, await call('delete_project', { id: p.id }).then(() => 'ok', String));
}
rmSync('D:/build/qa-fixtures/qa-rundetails', { recursive: true, force: true });
rmSync('D:/build/qa-fixtures/qa-rundetails-long', { recursive: true, force: true });
await app.done();
