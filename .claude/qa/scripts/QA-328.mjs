// QA-328: the plain Terminal view draws a solid black strip (xterm's default black viewport background) under the last row, light theme included.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-328.mjs   (throwaway instance 2 only; opens and closes one Command Prompt tab)
import { open, newTab, closeTab, run } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(4000);
const tab = await newTab(page, 'Command Prompt');
await run(page, 'echo qa328', 2000);
const info = await page.evaluate(() => {
  const vp = [...document.querySelectorAll('.xterm-viewport')].find((e) => e.offsetParent);
  const rows = vp.closest('.xterm').querySelector('.xterm-rows');
  const v = vp.getBoundingClientRect(), r = rows.getBoundingClientRect();
  const panel = vp.closest('.absolute');
  const at = document.elementFromPoint(v.right - 6, v.bottom - 4);
  return { theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light', viewportBg: getComputedStyle(vp).backgroundColor, panelBg: getComputedStyle(panel).backgroundColor,
    viewportBottom: Math.round(v.bottom), lastRowBottom: Math.round([...rows.children].at(-1).getBoundingClientRect().bottom), rows: rows.children.length,
    atRightEnd: `${at.tagName}.${String(at.className).slice(0, 90)}` };
});
console.log(JSON.stringify(info));
console.log('shot', await app.shot('QA-328-before-black-strip-under-terminal-view'));
await closeTab(page, tab);
await app.done();
const bug = info.viewportBg === 'rgb(0, 0, 0)' && info.viewportBg !== info.panelBg && info.viewportBottom - info.lastRowBottom > 2;
console.log(bug ? `BUG: ${info.viewportBottom - info.lastRowBottom} px black strip under the last row (${info.theme} theme)` : 'OK');
process.exitCode = bug ? 1 : 0;
