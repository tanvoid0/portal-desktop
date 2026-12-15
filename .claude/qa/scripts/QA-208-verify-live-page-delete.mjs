// QA-208 live, neighbourhood: (a) delete the project from its OWN page (More > Delete project) while its Terminal tab shell is live;
// (b) leave the project and come back to its Terminal tab: does it get a working shell or a dead pane?
//   node .claude/qa/scripts/QA-208-verify-live-page-delete.mjs
import { mkdirSync, writeFileSync, renameSync, rmSync, existsSync } from 'node:fs';
import { open } from './app.mjs';
const ROOT = 'C:/Users/tanvo/AppData/Local/Temp/claude/s/176956187959/scratchpad/qa-208-live2';
const dirC = `${ROOT}/qa-live-shell-c`;
mkdirSync(dirC, { recursive: true });
writeFileSync(`${dirC}/package.json`, '{ "name": "qa-live-shell-c", "version": "1.0.0" }');
const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const known = new Set((await invoke('get_terminal_processes', {})).map((p) => p.id));
const ptys = async () => (await invoke('get_terminal_processes', {})).filter((p) => !known.has(p.id) && (p.working_directory ?? '').includes('qa-live-shell-c')).map((p) => `${p.id.slice(0, 8)}:${p.pid}:${p.status}`);
const canRename = (d) => { try { renameSync(d, d + '-x'); renameSync(d + '-x', d); return true; } catch (e) { try { if (existsSync(d + '-x')) renameSync(d + '-x', d); } catch {} return e.code; } };
for (const p of await invoke('get_all_projects', {})) if (p.name === 'QA Live Shell C') await invoke('delete_project', { id: p.id });
const C = await invoke('create_project', { name: 'QA Live Shell C', path: dirC });
await page.goto(new URL(`/projects/${C.id}`, page.url()).href);
await page.getByText('QA Live Shell C').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(3000);
await page.getByRole('tab', { name: /^Terminal/ }).click();
await page.waitForTimeout(6000);
console.log('Terminal tab open: PTYs', JSON.stringify(await ptys()), '| rename ->', canRename(dirC));
// (a) delete from the project page while the shell is live
await page.getByRole('button', { name: 'More' }).click();
await page.getByRole('menuitem', { name: /Delete project/ }).click();
const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog')).first();
await dlg.waitFor({ timeout: 5000 });
await dlg.getByRole('button', { name: /Delete from Portal/ }).click();
await page.waitForTimeout(5000);
console.log('(a) deleted from own page, url', new URL(page.url()).pathname, '| PTYs', JSON.stringify(await ptys()), '| tab records', JSON.stringify(await page.evaluate(() => (JSON.parse(localStorage.getItem('portal-terminal-state') ?? '{}').tabs ?? []).filter((t) => t.title.includes('QA Live Shell C')).map((t) => t.title))), '| rename ->', canRename(dirC));
console.log('    shot', await app.shot('QA-208-after-live-delete-from-own-page-shell-gone'));
for (const p of await invoke('get_terminal_processes', {})) if (!known.has(p.id) && p.working_directory.includes('qa-live-shell-c') && p.status === 'running') { console.log('LEAK, killing own pty', p.id); await invoke('kill_terminal_process', { processId: p.id }); }
for (const p of await invoke('get_all_projects', {})) if (p.name === 'QA Live Shell C') await invoke('delete_project', { id: p.id });
try { rmSync(ROOT, { recursive: true, force: true }); } catch (e) { console.log('rm', e.code); }
console.log('cleanup: folder exists', existsSync(ROOT), '| project left', (await invoke('get_all_projects', {})).filter((p) => p.name === 'QA Live Shell C').length);
await app.done();
