// Lists the recent runs in the "QA run details*" fixture folders (newest first), or deletes them with --delete.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-214-218-runs.mjs [--delete]
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const del = process.argv.includes('--delete');
const app = await open('projects');
const invoke = (cmd, args) => app.page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const mine = (await invoke('get_recent_script_executions', { limit: 500 })).filter((e) =>
  (e.working_directory ?? e.workingDirectory ?? '').replace(/\\/g, '/').startsWith('D:/build/qa-fixtures/qa-rundetails')
);
for (const e of mine) {
  console.log(`${e.id} ${e.status.padEnd(9)} exit=${e.exit_code ?? e.exitCode ?? '-'} ${e.command}`);
  if (del) await invoke('delete_script_execution', { executionId: e.id });
}
console.log(del ? `deleted ${mine.length} runs` : `${mine.length} runs`);
await app.done();
