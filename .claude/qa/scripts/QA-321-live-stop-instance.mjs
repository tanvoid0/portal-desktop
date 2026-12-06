// QA-321 live teardown helper: stop the instance-2 exe (D:\build\cargo\portal-desktop\debug only) and everything below it. Nothing else.
import { execFileSync } from 'node:child_process';
import { allProcs, instanceExePid, descendants, killInstanceShells } from './QA-309-live-procs.mjs';
const root = instanceExePid();
if (!root) { console.log('instance exe not running'); process.exit(0); }
console.log('killed shells below the exe:', killInstanceShells([]).killed);
const kids = descendants(root, allProcs()).map((p) => p.pid);
execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', `Stop-Process -Force -Id ${[root, ...kids].join(',')} -ErrorAction SilentlyContinue`]);
console.log('stopped exe pid', root, 'and', kids.length, 'processes below it');
