// QA-338 through the real Terminal (command bar), which also leaves a saved screen for QA-340.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-338-terminal.mjs
// Throwaway instance with Learning on. Fake secret only; forgets the rows it created.
import { open } from './app.mjs';

const app = await open('terminal');
const { page } = app;
const call = (c, a) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [c, a]);
await page.waitForTimeout(4000);
const input = page.getByRole('textbox').filter({ visible: true }).first();
const commands = [
  'echo qa340-keep-me',
  '$env:DB_PASS = "hunter22"; echo "qa340-printed $env:DB_PASS"',
  'curl.exe -su bob:hunter22 http://127.0.0.1:9',
];
for (const command of commands) {
  await input.click();
  await input.fill(command);
  await input.press('Enter');
  await page.waitForTimeout(5000);
}
const rows = await call('get_all_patterns', {});
const stored = rows.map((r) => JSON.stringify(r));
console.log('patterns holding qa340-keep-me:', stored.filter((s) => s.includes('qa340-keep-me')).length);
console.log('patterns holding hunter22:', stored.filter((s) => s.includes('hunter22')).length);
const text = (await page.locator('main').innerText()).replace(/\n+/g, ' | ');
console.log('screen shows the printed value:', text.includes('qa340-printed hunter22'));
console.log('page says:', text.match(/[^|]*(password or token|not recorded|not learned)[^|]*/i)?.[0]?.trim() ?? '(nothing about refused commands)');
await app.shot('QA-338-after-terminal-password-commands');
for (const r of rows) await call('forget_learned_pattern', { patternId: r.id });
console.log('rows left:', (await call('get_all_patterns', {})).length);
await app.done();
