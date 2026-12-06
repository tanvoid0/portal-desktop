// QA-200 live: start the throwaway instance 2 (vite from the QA-200 worktree must already be on 1420). Prints the exe pid.
//   QA_WV2=<empty dir> node .claude/qa/scripts/QA-200-live-launch-instance.mjs
import { spawn } from 'node:child_process';
if (!process.env.QA_WV2) throw new Error('set QA_WV2 to an own WebView2 user data folder');
const env = { ...process.env, PORTAL_INSTANCE: '2', PORTAL_DAEMON_PORT: '18422', WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9223', WEBVIEW2_USER_DATA_FOLDER: process.env.QA_WV2 };
const child = spawn('D:\\build\\qa-exe-main\\portal_desktop.exe', [], { env, detached: true, stdio: 'ignore' });
child.unref();
console.log('exe pid', child.pid);
for (let i = 0; i < 60; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  try { if ((await fetch('http://127.0.0.1:9223/json/version')).ok) { console.log('CDP 9223 up'); process.exit(0); } } catch {}
}
console.log('CDP 9223 did not come up'); process.exit(1);
