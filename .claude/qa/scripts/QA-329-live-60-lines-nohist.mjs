// QA-329 live (round 3 copy of QA-329-live-60-lines.mjs, HISTFILE unset in a Git Bash tab): 60 lines in a Terminal-view tab, are all lines and the next prompt shown without pressing anything?
//   CDP_PORT=9223 node .claude/qa/scripts/QA-329-live-60-lines.mjs "Git Bash"|"PowerShell Core"|"Windows PowerShell" [shot-name]
// Opens its own tab (QA fixture) and closes it at the end.
import { open, newTab, closeTab } from './term-helpers.mjs';
import { unsetHistfile } from './term-nohist.mjs';
const [shell, shotName] = process.argv.slice(2);
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3000);
const tab = await newTab(page, shell);
console.log('tab', JSON.stringify(tab));
if (shell === 'Git Bash') await unsetHistfile(page, false); // keep the owner's ~/.bash_history untouched
await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click();
await page.waitForTimeout(2000);
await page.locator('.xterm:visible').first().click();
await page.waitForTimeout(500);
const screen = async () => (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '')).split('\n').map((l) => l.replace(/ /g, ' ').trimEnd()).filter((l) => l.trim());
console.log('--- fresh prompt screen:\n' + (await screen()).slice(-4).join('\n'));
// typing at a fresh prompt echoes at once: type without Enter, read after 150 ms
await page.keyboard.type('qa329echo', { delay: 15 });
await page.waitForTimeout(150);
const echoed = (await screen()).some((l) => l.includes('qa329echo'));
console.log('typed text echoed within 150 ms of last key:', echoed);
// clear the typed text
for (let i = 0; i < 9; i++) await page.keyboard.press('Backspace');
await page.waitForTimeout(300);
const cmd = shell === 'Git Bash'
  ? 'for i in $(seq 1 60); do echo line $i padding-padding-padding-padding; done'
  : '1..60 | % { "line $_ padding-padding-padding-padding" }';
await page.keyboard.type(cmd, { delay: 5 });
const t0 = Date.now();
await page.keyboard.press('Enter');
let seenLast = null, prompt = null;
while (Date.now() - t0 < 8000) {
  const s = await screen();
  const hasLast = s.some((l) => /^line 60 padding/.test(l.trim()));
  const last = s[s.length - 1] ?? '';
  if (hasLast && !/^line \d+ padding/.test(last.trim()) && !last.includes(cmd.slice(0, 20))) { seenLast = Date.now() - t0; prompt = last; break; }
  await page.waitForTimeout(50);
}
console.log('last line + prompt visible after ms:', seenLast, 'prompt line:', JSON.stringify(prompt));
await page.waitForTimeout(1500); // still quiet, nothing pressed
const s = await screen();
console.log('--- bottom of screen after 1.5 s more (no key pressed):\n' + s.slice(-6).join('\n'));
if (shotName) console.log('shot', await app.shot(shotName));
// scroll up and collect all line numbers the buffer holds
const seen = new Set();
const collect = async () => { for (const l of await screen()) { const m = /^line (\d+) padding-padding-padding-padding$/.exec(l.trim()); if (m) seen.add(Number(m[1])); } };
await collect();
for (let i = 0; i < 12; i++) { await page.locator('.xterm:visible').first().hover(); await page.mouse.wheel(0, -300); await page.waitForTimeout(200); await collect(); }
const missing = []; for (let i = 1; i <= 60; i++) if (!seen.has(i)) missing.push(i);
console.log('lines 1..60 found in buffer:', seen.size, 'missing:', JSON.stringify(missing));
await page.mouse.wheel(0, 5000);
await page.waitForTimeout(500);
await closeTab(page, tab);
await app.done();
