// QA-321 live run, step D: the Rust answerer alone. A terminal created over the instance's own daemon RPC (18422), no webview, no xterm, nobody subscribed.
// After 5 s the shell's OS threads/handles are read: healthy = it started (Git Bash 4 threads / 90 handles / 1 child, PowerShell ~27 threads / ~740 handles); stalled = 1 thread / 25 handles.
//   node .claude/qa/scripts/QA-321-live-rpc-no-frontend.mjs [bash|powershell.exe ...]
import { rpc } from './term-helpers.mjs';
import { allProcs, describeShell } from './QA-309-live-procs.mjs';
const shells = process.argv.slice(2).length ? process.argv.slice(2) : ['bash', 'powershell.exe'];
for (const shell of shells) {
  const p = await rpc('create_terminal_process', { request: { tab_id: `qa321-rpc-${Date.now()}`, shell, working_directory: '', environment: {}, cols: 100, rows: 30 } });
  if (!p || !p.id) { console.log(shell, 'create failed:', JSON.stringify(p).slice(0, 200)); continue; }
  await new Promise((r) => setTimeout(r, 5000));
  const cur = await rpc('get_terminal_process', { processId: p.id });
  console.log(`${shell}: process ${p.id} status=${cur?.status} |`, cur?.pid ? describeShell(cur.pid, allProcs()) : 'no pid');
  await rpc('kill_terminal_process', { processId: p.id });
}
