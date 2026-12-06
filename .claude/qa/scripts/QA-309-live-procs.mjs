// QA-309 live run helpers: look at the shells of the dev instance 2 exe, and nothing else.
// The only exe ever considered is the one in D:\build\cargo\portal-desktop\debug (the throwaway instance 2); the installed release is never touched.
import { execFileSync } from 'node:child_process';

export const INSTANCE_EXE = 'D:\\build\\cargo\\portal-desktop\\debug\\portal_desktop.exe'.toLowerCase();

function ps(command) {
  return execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

export function allProcs() {
  const out = ps(
    'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,ThreadCount,HandleCount,@{n="Created";e={$_.CreationDate.ToString("o")}} | ConvertTo-Json -Compress'
  );
  const list = JSON.parse(out);
  return (Array.isArray(list) ? list : [list]).map((p) => ({
    pid: p.ProcessId,
    ppid: p.ParentProcessId,
    name: p.Name,
    path: p.ExecutablePath,
    threads: p.ThreadCount,
    handles: p.HandleCount,
    created: p.Created,
  }));
}

/** pid of the instance-2 exe (by full path), or null. */
export function instanceExePid(procs = allProcs()) {
  const hit = procs.filter((p) => (p.path ?? '').toLowerCase() === INSTANCE_EXE);
  return hit.length ? hit[0].pid : null;
}

/** Every process below `root`, walking parent links. */
export function descendants(root, procs = allProcs()) {
  const out = [];
  const seen = new Set([root]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of procs) if (!seen.has(p.pid) && seen.has(p.ppid)) { seen.add(p.pid); out.push(p); grew = true; }
  }
  return out;
}

export const isShell = (p) => /^(powershell|pwsh|bash|cmd|wsl)\.exe$/i.test(p.name);

/** One-line view of a shell for the report: pid, threads, handles, child shells/processes. */
export function describeShell(pid, procs = allProcs()) {
  const me = procs.find((p) => p.pid === pid);
  if (!me) return `pid ${pid}: gone`;
  const kids = descendants(pid, procs).filter((p) => !/^(conhost|openconsole)\.exe$/i.test(p.name));
  return `pid ${pid} ${me.name}: ${me.threads} threads, ${me.handles} handles, ${kids.length} child(ren)${kids.length ? ' [' + kids.map((k) => `${k.name}:${k.pid}`).join(', ') + ']' : ''}`;
}

/** Kill the shells (and their conhost) that descend from the instance-2 exe, except `keep`. Refuses anything that is not below that exe. */
export function killInstanceShells(keep = []) {
  const procs = allProcs();
  const root = instanceExePid(procs);
  if (!root) return { killed: 0, root: null };
  const below = descendants(root, procs);
  const keepSet = new Set(keep);
  // keep the shells to keep and everything below them
  for (const k of keep) for (const d of descendants(k, procs)) keepSet.add(d.pid);
  // shells only: their conhost goes away with them
  const victims = below.filter((p) => !keepSet.has(p.pid) && isShell(p));
  const ids = victims.map((v) => v.pid).filter((id) => below.some((b) => b.pid === id));
  if (ids.length) ps(`Stop-Process -Force -Id ${ids.join(',')} -ErrorAction SilentlyContinue`);
  return { killed: ids.length, root };
}
