// QA-313 probe: typed `exit` in each shell: the History row output and whether a block keeps spinning. Also one tab each of PowerShell Core and WSL where they start (echo twice = two rows).
//   CDP_PORT=9223 node .claude/qa/scripts/QA-313-exit-row-per-shell.mjs   (dev instance 2). Opens one tab per shell and closes it again.
import { open, rpc, run, ensurePanel, newTab, closeTab } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
for (const shell of ['Command Prompt', 'PowerShell', 'Git Bash', 'PowerShell Core', 'WSL', 'Windows PowerShell']) {
  let tab;
  try { tab = await newTab(page, shell); } catch (e) { console.log(`${shell}: could not open a tab (${String(e.message).split('\n')[0]})`); continue; }
  await ensurePanel(page, true);
  await run(page, 'echo qa313-a', 2500); await run(page, 'echo qa313-b', 2500);
  const before = await rpc('load_command_history', { tabId: tab.id });
  await run(page, 'exit', 4000);
  const st = await rpc('load_command_history', { tabId: tab.id });
  const spin = await page.locator('[class*=animate-spin]:visible').count();
  console.log(`${shell} (${tab.shell}): rows before exit ${before.length} [${before.map((s) => s.exit_code ?? 'null').join(',')}], after ${st.length}; exit row: ${JSON.stringify(st.filter((s) => s.command === 'exit').map((s) => [s.exit_code, s.duration, s.output]))}; spinners after exit: ${spin}`);
  if (shell === 'Git Bash') console.log('shot', await app.shot('QA-313-before-exit-block-per-shell-gitbash'));
  await closeTab(page, tab);
}
await app.done();
