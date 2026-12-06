// Neighbourhood check: what draws the black bar at the bottom of the plain Terminal view? (throwaway instance 2; opens and closes one tab per profile)
import { open, newTab, closeTab, run } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(4000);
for (const profile of ['Command Prompt', 'PowerShell']) {
  const tab = await newTab(page, profile);
  if (profile === 'PowerShell') {
    // switch the tab to the plain terminal view with the toggle left of the input bar
    const btns = page.locator('input[placeholder^="Enter command"]:visible').first();
    await page.locator('button[title*="erminal" i]:visible, [aria-label*="erminal view" i]:visible').first().click().catch((e) => console.log('no view toggle found', e.message.split('\n')[0]));
    await page.waitForTimeout(2000);
  }
  await run(page, 'echo qa-bar', 2000);
  const info = await page.evaluate(() => {
    const xt = [...document.querySelectorAll('.xterm')].find((e) => e.offsetParent);
    if (!xt) return { xterm: false };
    const r = xt.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + 200, 727);
    const desc = (e) => e ? `${e.tagName}.${String(e.className).slice(0, 80)} h=${Math.round(e.getBoundingClientRect().height)} y=${Math.round(e.getBoundingClientRect().top)} bg=${getComputedStyle(e).backgroundColor}` : null;
    const chain = []; for (let e = hit; e && chain.length < 5; e = e.parentElement) chain.push(desc(e));
    const dark = [...(xt.closest('div')?.parentElement?.querySelectorAll('*') ?? [])].filter((e) => e.offsetParent && getComputedStyle(e).backgroundColor === 'rgb(0, 0, 0)').slice(0, 5).map(desc);
    return { xterm: true, xtermRect: [Math.round(r.top), Math.round(r.bottom), Math.round(r.height)], hitChain: chain, dark };
  });
  console.log(profile, JSON.stringify(info, null, 1));
  console.log('shot', await app.shot(`QA-326-after-${profile.replace(/\s+/g, '-').toLowerCase()}-terminal-view-bottom`));
  await closeTab(page, tab);
}
await app.done();
