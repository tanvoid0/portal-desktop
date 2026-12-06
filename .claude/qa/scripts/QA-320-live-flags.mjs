// QA-320 live run, step D: the "ignore CTRL+C" attribute (QA-320-live-flags.ps1).
//   node .claude/qa/scripts/QA-320-live-flags.mjs control    -> a node started detached from node vs plainly (the mechanism, no Portal involved)
//   node .claude/qa/scripts/QA-320-live-flags.mjs instance   -> the instance-2 exe (D:\build\cargo\portal-desktop\debug only) and the shells below it
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { allProcs, instanceExePid, descendants, isShell } from './QA-309-live-procs.mjs';
const ps1 = fileURLToPath(new URL('./QA-320-live-flags.ps1', import.meta.url));
const args = (pids, out) => ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1, '-Pids', pids.join(','), ...(out ? ['-Out', out] : [])];
const read = (pids) => execFileSync('powershell', args(pids), { encoding: 'utf8' }).trim();
const mode = process.argv[2] ?? 'instance';
if (mode === 'control') {
  console.log('plain child of node (and node itself):\n' + read(['self', String(process.pid)]));
  const out = join(tmpdir(), `qa320-control-${Date.now()}.txt`);
  spawn(process.execPath, [fileURLToPath(new URL('./QA-320-live-flags-detached-child.mjs', import.meta.url)), out], { detached: true, stdio: 'ignore' }).unref(); // what ensure-portal.mjs / the QA instance helpers do
  for (let i = 0; i < 20 && !existsSync(out); i++) await new Promise((r) => setTimeout(r, 500));
  await new Promise((r) => setTimeout(r, 500));
  console.log('node started with spawn(..., { detached: true }), and the PowerShell it starts:\n' + (existsSync(out) ? readFileSync(out, 'utf8').trim() : 'no output'));
} else {
  const procs = allProcs(); const root = instanceExePid(procs);
  if (!root) { console.log('instance exe not running'); process.exit(1); }
  const shells = descendants(root, procs).filter(isShell);
  console.log(read([String(root), ...shells.map((s) => String(s.pid))]));
}
