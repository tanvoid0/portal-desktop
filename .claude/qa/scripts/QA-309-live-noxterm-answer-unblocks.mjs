// QA-309 live run: does a no-xterm consumer start once someone answers ConPTY's cursor query? Script-runner path (bash, no xterm), the reply ESC[1;1R is sent by hand through the app's own send_terminal_input after 6 s.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-309-live-noxterm-answer-unblocks.mjs
import { open, rpc } from './term-helpers.mjs';
import { allProcs, describeShell } from './QA-309-live-procs.mjs';
const app = await open('terminal'); const { page } = app; await page.waitForTimeout(4000);
const r = await page.evaluate(async () => {
  const { TerminalService } = await import('/src/lib/domains/terminal/services/terminalService.ts');
  const proc = await TerminalService.createProcess(`script-qa309-answer-${Date.now()}`, { shell: 'bash', working_directory: '/home/tan' });
  let out = ''; const sleep = (ms) => new Promise((x) => setTimeout(x, ms));
  const unsub = await TerminalService.subscribeToOutput(proc.id, (o) => { out += o.content; });
  await TerminalService.sendInput(proc.id, 'echo qa309-$((40+2))\n');
  await sleep(6000);
  const before = /qa309-42/.test(out);
  const t0 = performance.now();
  await TerminalService.sendInput(proc.id, '\x1b[1;1R'); // what an xterm would have answered
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline && !/qa309-42/.test(out)) await sleep(250);
  const after = /qa309-42/.test(out);
  unsub();
  return { procId: proc.id, finishedBeforeReply: before, finishedAfterReply: after, msAfterReply: Math.round(performance.now() - t0) };
});
console.log(JSON.stringify(r));
const pid = (await rpc('get_terminal_process', { processId: r.procId }))?.pid;
console.log('OS view after the reply:', pid ? describeShell(pid, allProcs()) : 'no pid');
await rpc('kill_terminal_process', { processId: r.procId });
await app.done();
