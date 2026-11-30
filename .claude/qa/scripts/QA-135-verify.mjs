// QA-135 verify WITHOUT sending: composer placeholder per mode, and the live fan-out decision
// (a pure function on the session singleton). Never presses Send or Ctrl+Enter.
import { open } from './app.mjs';

const app = await open('ai/coder');
const { page } = app;
const ls = await page.evaluate(() => ({ ...localStorage }));
await page.getByPlaceholder(/Ask the coder|What should|Describe|task/i).first().waitFor({ timeout: 45000 });
const box = page.locator('main textarea').first();
const decide = () =>
  page.evaluate(async () => {
    const url = '/src/lib/domains/coder/state/coderSession.svelte.ts';
    const { coderSession } = await import(/* @vite-ignore */ url);
    return {
      mode: coderSession.agentMode,
      twoLines: coderSession.looksLikeMultitaskInput('fix the header\nthen update the docs'),
      pastedChecklist: coderSession.looksLikeMultitaskInput('- one\n- two\n- three'),
    };
  });
console.log('placeholder', await box.getAttribute('placeholder'));
console.log('decision', JSON.stringify(await decide()));
console.log(await app.shot('QA-135-after-composer-auto-mode'));
// Shift+Tab cycles the mode; walk the cycle until Multitask, then come back round.
await box.focus();
const seen = [];
for (let i = 0; i < 8; i++) {
  await page.keyboard.press('Shift+Tab');
  await page.waitForTimeout(300);
  const d = await decide();
  seen.push(`${d.mode}:twoLines=${d.twoLines}`);
  if (d.mode === 'multitask') {
    console.log('multitask placeholder', await box.getAttribute('placeholder'));
    console.log(await app.shot('QA-135-after-composer-multitask-mode'));
  }
  if (d.mode === 'auto') break;
  await box.focus();
}
console.log('cycle', seen.join(' | '));
await page.evaluate((v) => { localStorage.clear(); for (const [k, x] of Object.entries(v)) localStorage.setItem(k, x); }, ls);
await page.goto(new URL('/', page.url()).href);
await app.done();
