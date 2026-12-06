// QA-309 live run, "Not covered" consumers of createProcess that have no xterm: (1) the custom-script runner path, (2) the coder agent's oneshot terminal command.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-309-live-noxterm-consumers.mjs [seconds=25]
// Neither is reachable from a screen of the app as far as grep shows (ScriptRunner is exported but mounted nowhere; the coder oneshot path needs an agent
// tool call), so the same code is driven from the page by importing the app's own modules (Vite serves them at /src/...). No network, no AI call.
// After each, the shell's pid, threads and handles are read from the OS; the process is killed through the app's own kill command (a QA-created process).
import { open, rpc } from './term-helpers.mjs';
import { allProcs, describeShell } from './QA-309-live-procs.mjs';
const secs = Number(process.argv[2] ?? 25);
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(4000);

// 1. scriptRunner.svelte.ts handleRun: createProcess(shell 'bash', cwd '/home/tan'), subscribe, then sendInput(command + '\n').
const one = await page.evaluate(async (secs) => {
  const { TerminalService } = await import('/src/lib/domains/terminal/services/terminalService.ts');
  const t0 = performance.now();
  const tabId = `script-qa309-hello-${Date.now()}`;
  let proc, out = '';
  try {
    proc = await TerminalService.createProcess(tabId, { shell: 'bash', working_directory: '/home/tan' });
  } catch (e) { return { error: 'createProcess threw: ' + (e && e.message ? e.message : String(e)) }; }
  const unsub = await TerminalService.subscribeToOutput(proc.id, (o) => { out += o.content; });
  await TerminalService.sendInput(proc.id, 'echo qa309-$((40+2))\n');
  const deadline = Date.now() + secs * 1000;
  while (Date.now() < deadline && !/qa309-42/.test(out)) await new Promise((r) => setTimeout(r, 250));
  const finished = /qa309-42/.test(out);
  const ms = Math.round(performance.now() - t0);
  unsub();
  return { procId: proc.id, pid: proc.pid, tabId, finished, ms, out: out.slice(0, 400) };
}, secs);
console.log('1. script runner path:', JSON.stringify(one));
const onePid = one.pid ?? (one.procId ? (await rpc('get_terminal_process', { processId: one.procId }))?.pid : null); // the create response has no pid yet
console.log('   OS view:', onePid ? describeShell(onePid, allProcs()) : 'no pid');
if (one.procId) await rpc('kill_terminal_process', { processId: one.procId });

// 2. coderTerminalCoordinator.runOneshotPty: a oneshot coder tab, agent command 'echo qa309-hello'.
const two = await page.evaluate(async (secs) => {
  const { coderTerminalStore } = await import('/src/lib/domains/coder/state/coderTerminalStore.svelte.ts');
  const co = await import('/src/lib/domains/coder/services/coderTerminalCoordinator.ts');
  const threadId = 'qa309-thread';
  const root = 'D:\\projects\\portal-desktop-qa-309';
  const tab = coderTerminalStore.createTab(threadId, { workspaceRoot: root, createdBy: 'agent', kind: 'oneshot' });
  const t0 = performance.now();
  const pending = co.executeAgentCommand({ threadId, callId: 'qa309-c1', command: 'echo qa309-hello', workspaceRoot: root, terminalId: tab.id });
  const result = await Promise.race([pending, new Promise((r) => setTimeout(() => r('__TIMEOUT__'), secs * 1000))]);
  const ms = Math.round(performance.now() - t0);
  if (result === '__TIMEOUT__') co.abortAgentCommands(threadId);
  return { tabId: tab.tabId, finished: result !== '__TIMEOUT__', ms, result: String(result).slice(0, 300) };
}, secs);
console.log('2. coder oneshot command:', JSON.stringify(two));
const procs = ((await rpc('get_terminal_processes')) || []).filter((p) => p.tab_id === two.tabId);
const os = allProcs();
for (const p of procs) { console.log('   process', p.id, p.command, p.status, '| OS view:', p.pid ? describeShell(p.pid, os) : 'no pid'); await rpc('kill_terminal_process', { processId: p.id }); }
await app.done();
