// QA-320 live helper (run detached by QA-320-live-flags.mjs): reads its own and its child PowerShell's flags, writes them to the file in argv[2].
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ps1 = fileURLToPath(new URL('./QA-320-live-flags.ps1', import.meta.url));
const read = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1, '-Pids', `self,${process.pid}`], { encoding: 'utf8', windowsHide: true }).trim();
writeFileSync(process.argv[2], read);
