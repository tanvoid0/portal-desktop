// QA-135 reopen repro (no Send): on a New session with no thread yet, visit Multitask then go back to Auto.
// The 2-line fan-out decision stays true because coderSession.multitaskMode is never cleared (no thread -> changeAgentMode skips it).
import { open } from './app.mjs';
const app = await open('ai/coder');
const { page } = app;
const box = page.locator('main textarea').first();
await box.waitFor({ timeout: 45000 });
const state = () => page.evaluate(async () => {
  const { coderSession: s } = await import(/* @vite-ignore */ '/src/lib/domains/coder/state/coderSession.svelte.ts');
  return { mode: s.agentMode, thread: s.thread?.id ?? null, multitaskMode: s.multitaskMode, twoLinesFansOut: s.looksLikeMultitaskInput('fix the header\nthen update the docs') };
});
console.log('fresh      ', JSON.stringify(await state()));
const modeCycle = async (until) => { await box.focus(); for (let i = 0; i < 8; i++) { await page.keyboard.press('Shift+Tab'); await page.waitForTimeout(300); const s = await state(); if (s.mode === until) return s; await box.focus(); } };
await modeCycle('multitask');
console.log('multitask  ', JSON.stringify(await state()));
await modeCycle('auto');
const back = await state();
console.log('back->auto ', JSON.stringify(back));
console.log('placeholder', await box.getAttribute('placeholder'));
await app.shot('QA-135-after-auto-mode-after-multitask-visit');
console.log(back.mode === 'auto' && back.twoLinesFansOut ? 'FAIL: Auto mode still fans out 2 lines after visiting Multitask' : 'PASS');
await page.goto(new URL('/', page.url()).href);  // fresh page state (module state resets on navigation reload)
await app.done();
