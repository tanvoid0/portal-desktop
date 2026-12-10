// QA-216 probe: run the fixture's test.js (stdout "running 2 tests", stderr "FAIL ..." in that order, 5 ms apart)
// several times and print the stored log order of each run.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-216-probe-testjs.mjs [command] [repeats]
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const command = process.argv[2] ?? 'node test.js';
const repeats = Number(process.argv[3] ?? 4);
const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
let wrong = 0;
for (let n = 1; n <= repeats; n++) {
  const id = await invoke('execute_script', {
    params: { command, parameters: {}, workingDirectory: 'D:/build/qa-fixtures/qa-rundetails' },
  });
  let full;
  for (let i = 0; i < 120; i++) {
    await page.waitForTimeout(400);
    full = await invoke('get_script_execution', { executionId: id });
    if (full && !['pending', 'queued', 'running'].includes(full.status)) break;
  }
  const lines = full.output.split('\n').filter(Boolean);
  const iRun = lines.findIndex((l) => l.startsWith('running 2 tests'));
  const iFail = lines.findIndex((l) => l.startsWith('FAIL'));
  const inOrder = iRun >= 0 && iFail >= 0 && iRun < iFail;
  if (!inOrder) wrong++;
  console.log(`run ${n}: exit=${full.exit_code ?? full.exitCode} "running 2 tests" at ${iRun}, "FAIL" at ${iFail} -> ${inOrder ? 'in print order' : 'OUT OF ORDER'}; log: ${JSON.stringify(lines)}`);
}
console.log(`${wrong}/${repeats} runs stored out of print order`);
await app.done();
