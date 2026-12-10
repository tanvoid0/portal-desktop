// QA-216 probe at API level: run `node mix.js <lines> 0 <gap>` in the fixture folder through execute_script
// (the same backend path as an Actions run) and print how the stored log is ordered.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-216-probe-order.mjs "<lines>:<gap>" ["<lines>:<gap>" ...]
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const specs = process.argv.slice(2);
const dir = 'D:/build/qa-fixtures/qa-rundetails';
const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
for (const spec of specs) {
  const [lines, gap] = spec.split(':');
  const id = await invoke('execute_script', {
    params: { command: `node mix.js ${lines} 0 ${gap}`, parameters: {}, workingDirectory: dir },
  });
  let full;
  for (let i = 0; i < 120; i++) {
    await page.waitForTimeout(500);
    full = await invoke('get_script_execution', { executionId: id });
    if (full && !['pending', 'queued', 'running'].includes(full.status)) break;
  }
  const out = full.output;
  const tags = [...out.matchAll(/^([OE])(\d{5}) /gm)].map((m) => Number(m[2]));
  const bad = tags.filter((n, i) => i > 0 && n < tags[i - 1]).length;
  // longest run of consecutive same-stream lines in the stored order
  const streams = [...out.matchAll(/^([OE])\d{5} /gm)].map((m) => m[1]);
  let longest = 0, cur = 0;
  streams.forEach((s, i) => { cur = i && s === streams[i - 1] ? cur + 1 : 1; longest = Math.max(longest, cur); });
  console.log(`${spec.padEnd(10)} status=${full.status} lines=${tags.length}/${lines} order-breaks=${bad} longest-same-stream-run=${longest} id=${id}`);
}
await app.done();
