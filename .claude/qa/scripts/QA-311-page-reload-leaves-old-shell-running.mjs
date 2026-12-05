// QA-311: every page reload (header "Refresh page" button, F5) leaves the previous PowerShell + conhost running; they pile up under the app.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-311-page-reload-leaves-old-shell-running.mjs <app-exe-pid>   (dev instance 2; the pid of ITS portal_desktop.exe)
import { open } from './term-helpers.mjs';
import { execSync } from 'node:child_process';
const pid = Number(process.argv[2]); if (!pid) throw new Error('pass the instance exe pid');
const count = () => Number(execSync(`powershell -NoProfile -Command "(Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ${pid} -and $_.Name -eq 'powershell.exe' } | Measure-Object).Count"`).toString().trim());
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(4000);
const start = count();
console.log('PowerShell children of the app after load:', start);
for (let i = 1; i <= 3; i++) { await page.getByRole('button', { name: 'Refresh page' }).click(); await page.waitForLoadState('load'); await page.waitForTimeout(4000); console.log(`after Refresh page #${i}:`, count()); }
console.log(count() >= start + 3 ? 'BUG: one shell left behind per reload (tab keeps one live shell, the rest are orphans)' : 'ok');
await app.done();
