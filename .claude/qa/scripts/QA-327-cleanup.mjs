// Removes the QA-327 fixture project "QA cwd env" and its folder.
import { rmSync } from 'node:fs';
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';
const app = await open('projects');
const call = (c, a) => app.page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [c, a]);
const p = (await call('get_all_projects')).find((p) => p.name === 'QA cwd env');
if (p) console.log('delete', p.id, await call('delete_project', { id: p.id }).then(() => 'ok', String));
rmSync('D:\build\qa-fixtures\qa327', { recursive: true, force: true });
await app.done();
