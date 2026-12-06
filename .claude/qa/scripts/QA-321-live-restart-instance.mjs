// QA-321 live helper: stop the instance-2 exe (the one at D:\build\cargo\portal-desktop\debug only, and the shells below it), start it again with the same env, wait for CDP 9223.
//   node .claude/qa/scripts/QA-321-live-restart-instance.mjs
import { execFileSync, spawn } from 'node:child_process';
import { allProcs, instanceExePid, descendants, killInstanceShells, INSTANCE_EXE } from './QA-309-live-procs.mjs';
const ps = (c) => execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', c], { encoding: 'utf8' });
const procs = allProcs(); const root = instanceExePid(procs);
if (root) {
  const k = killInstanceShells([]); console.log('killed shells below the exe:', k.killed);
  const kids = descendants(root, allProcs()).map((p) => p.pid);
  ps(`Stop-Process -Force -Id ${[root, ...kids].join(',')} -ErrorAction SilentlyContinue`);
  console.log('stopped instance exe pid', root, 'and', kids.length, 'child processes below it');
} else console.log('instance exe was not running');
await new Promise((r) => setTimeout(r, 4000));
const env = { ...process.env, PORTAL_INSTANCE: '2', PORTAL_DAEMON_PORT: '18422', WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9223', WEBVIEW2_USER_DATA_FOLDER: process.env.QA_WV2 };
const child = spawn(INSTANCE_EXE, [], { env, detached: true, stdio: 'ignore' }); child.unref();
for (let i = 0; i < 40; i++) { await new Promise((r) => setTimeout(r, 1500)); try { const r = await fetch('http://127.0.0.1:9223/json/version'); if (r.ok) { console.log('CDP 9223 up, new exe pid', instanceExePid()); process.exit(0); } } catch {} }
console.log('CDP 9223 did not come up'); process.exit(1);
