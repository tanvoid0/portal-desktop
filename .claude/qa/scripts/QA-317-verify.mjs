// QA-317 verification (second tester pass): which process each profile really starts, and that PowerShell / Git Bash tabs are unchanged.
//   EXE_PID=<pid of the instance-2 portal_desktop.exe> CDP_PORT=9223 node .claude/qa/scripts/QA-317-verify.mjs   (throwaway instance 2 only)
import { execFileSync } from 'node:child_process';
import { open, newTab, closeTab, run, input, rows } from './term-helpers.mjs';
const exePid = Number(process.env.EXE_PID);
if (!exePid) throw new Error('set EXE_PID');
const procs = () => JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress'], { maxBuffer: 1 << 26 }).toString());
const shellsUnder = (pid) => {
  const all = procs(); const kids = new Map();
  for (const p of all) (kids.get(p.ParentProcessId) ?? kids.set(p.ParentProcessId, []).get(p.ParentProcessId)).push(p);
  const out = []; const walk = (id) => { for (const k of kids.get(id) ?? []) { out.push(k); walk(k.ProcessId); } }; walk(pid);
  return out.filter((p) => /^(cmd|wsl|powershell|pwsh|bash|sh|zsh)\.exe$/i.test(p.Name)).map((p) => `${p.Name}(${p.ProcessId}) ${String(p.CommandLine ?? '')}`);
};
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
let bad = 0;
const check = (ok, what) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); };
// drop the tabs earlier QA runs injected, so only the tab under test starts a shell
await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('portal-terminal-state')); s.tabs = s.tabs.filter((t) => !String(t.id).startsWith('qa317-')); s.activeTabId = s.tabs[0]?.id ?? null; localStorage.setItem('portal-terminal-state', JSON.stringify(s)); });
await page.reload(); await page.waitForLoadState('load'); await page.waitForTimeout(6000);
const snap = () => new Set(shellsUnder(exePid).map((s) => s.split(' ')[0]));
const fresh = (before) => shellsUnder(exePid).filter((s) => !before.has(s.split(' ')[0]));
const short = (s) => s.slice(0, 120);

for (const [profile, wantProc] of [['Command Prompt', /^cmd\.exe/i], ['WSL', /^wsl\.exe/i], ['Ubuntu', /^wsl\.exe.* -d Ubuntu/i]]) {
  const before = snap();
  const tab = await newTab(page, profile);
  const now = fresh(before);
  console.log(`${profile}: tab.shell=${tab.shell}; shell processes started by this tab: ${JSON.stringify(now.map(short))}`);
  check(now.some((s) => wantProc.test(s)), `${profile} tab starts a ${wantProc} process`);
  const ps = now.filter((s) => /^(powershell|pwsh)\.exe/i.test(s));
  check(ps.length === 0, `${profile} tab did not start any PowerShell`);
  await closeTab(page, tab);
}

for (const [profile, cmd] of [['PowerShell', 'echo qa317-ok'], ['Git Bash', 'echo qa317-ok']]) {
  const before = snap();
  const tab = await newTab(page, profile);
  const hasBar = (await input(page).count()) > 0;
  check(hasBar, `${profile}: blocks input bar is there`);
  if (hasBar) {
    await run(page, cmd, 3000);
    const list = await rows(page).catch(() => []);
    const text = (await page.locator('body').innerText());
    check(/qa317-ok/.test(text), `${profile}: command ran and its output is on screen`);
    console.log(`${profile}: tab.shell=${tab.shell}; blocks: ${JSON.stringify(list.slice(0, 2))}; panel: ${(text.match(/Command Blocks\s*\d+ total/) ?? ['(no count)'])[0].replace(/\s+/g, ' ')}`);
    if (!process.env.NOSHOT) console.log('shot', await app.shot(`QA-317-after-${profile.replace(/\s+/g, '-').toLowerCase()}-tab-unchanged`));
  }
  const now = fresh(before);
  console.log(`${profile}: shell processes started by this tab: ${JSON.stringify(now.map(short))}`);
  if (profile === 'Git Bash') check(now.some((s) => /^bash\.exe/i.test(s)), `${profile}: starts a bash.exe process`);
  if (profile === 'PowerShell') check(now.some((s) => /^powershell\.exe.*-Command/i.test(s)), `${profile}: starts powershell.exe with the integration script`);
  await closeTab(page, tab);
}
console.log(bad ? `BUG: ${bad} check(s) failed` : 'OK');
await app.done();
process.exitCode = bad ? 1 : 0;
