// QA-208 live: state left by an interrupted run (A has a shell started from the Terminal tab, then the page was reloaded).
// Deletes "QA Live Shell A" through the Projects list and reports whether that shell ends and the folder frees up.
import { renameSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { open } from './app.mjs';
const dirA = 'C:/Users/tanvo/AppData/Local/Temp/claude/s/176956187959/scratchpad/qa-208-live/qa-live-shell-a';
const ps = (c) => execFileSync('powershell.exe', ['-NoProfile', '-Command', c], { encoding: 'utf8' });
const kids = () => ps(`Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq 31960 -and $_.Name -notmatch 'msedgewebview2|agent-platformd' } | ForEach-Object { "$($_.Name)#$($_.ProcessId)" }`).trim().split(/\r?\n/).filter(Boolean);
const canRename = (d) => { try { renameSync(d, d + '-x'); renameSync(d + '-x', d); return true; } catch (e) { try { if (existsSync(d + '-x')) renameSync(d + '-x', d); } catch {} return e.code; } };
const app = await open('projects');
const { page } = app;
await page.waitForTimeout(4000);
console.log('before delete: children', JSON.stringify(kids()), '| rename ->', canRename(dirA));
await page.getByPlaceholder('Search projects...').fill('QA Live Shell A');
await page.waitForTimeout(1200);
await page.getByText('QA Live Shell A', { exact: true }).first().hover();
await page.getByRole('button', { name: /Actions for QA Live Shell A/ }).click();
await page.getByRole('menuitem', { name: /Delete/ }).click();
const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog')).first();
await dlg.waitFor({ timeout: 5000 });
console.log('dialog:', (await dlg.innerText()).replace(/\s+/g, ' ').slice(0, 200));
await dlg.getByRole('button', { name: /Delete from Portal/ }).click();
await page.waitForTimeout(5000);
console.log('after delete: children', JSON.stringify(kids()), '| rename ->', canRename(dirA));
console.log('shot', await app.shot('QA-208-after-live-orphan-after-reload-delete'));
await app.done();
