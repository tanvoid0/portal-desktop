// QA-208: opening a project page opens a shell in its folder that outlives the project. Own temp
// project; the Terminal tab is never clicked. Closes its leftover terminal tab record afterwards.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from './app.mjs';

const dir = mkdtempSync(join(tmpdir(), 'qa-208-'));
const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const tabs = () =>
  page.evaluate(() => (JSON.parse(localStorage.getItem('portal-terminal-state') ?? '{}').tabs ?? []).filter((t) => t.workingDirectory?.includes('qa-208-')).map((t) => ({ title: t.title, hasProcess: !!t.processId })));
const removable = () => {
  try {
    rmSync(dir, { recursive: true, force: true });
    return true;
  } catch (e) {
    return e.code;
  }
};
const project = await invoke('create_project', { name: 'QA shell repro', path: dir.split(String.fromCharCode(92)).join('/') });
console.log('tabs before visiting', JSON.stringify(await tabs()));
await page.goto(new URL(`/projects/${project.id}`, page.url()).href);
await page.getByText('QA shell repro').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(6000);
console.log('tabs after visiting the overview', JSON.stringify(await tabs()));
await invoke('delete_project', { id: project.id });
await page.goto(new URL('/terminal', page.url()).href);
await page.waitForTimeout(5000);
console.log('tabs after deleting the project', JSON.stringify(await tabs()));
console.log(await app.shot('QA-208-before-terminal-tab-of-deleted-project'));
console.log('folder removable:', removable());
await app.done();
