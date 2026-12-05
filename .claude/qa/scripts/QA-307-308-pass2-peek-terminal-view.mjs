// QA-307/308 second pass helper: open a tab's Terminal view (xterm) and print the visible screen + a shot.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-307-308-pass2-peek-terminal-view.mjs "Terminal 2" <shot-name>
import { open } from './term-helpers.mjs';
const title = process.argv[2] ?? 'Terminal 2';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3000);
await page.locator(`[aria-label="Tab: ${title}"]`).click(); await page.waitForTimeout(1500);
await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click(); await page.waitForTimeout(1500);
const dom = await page.locator('.xterm-rows:visible').first().innerText().catch(() => '');
console.log(dom.split('\n').filter((l) => l.trim()).slice(-25).join('\n'));
console.log('shot', await app.shot(process.argv[3] ?? 'QA-307-308-pass2-peek'));
await app.done();
