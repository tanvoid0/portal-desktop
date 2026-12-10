// QA-379 repro: in Actions > History, clicking a run low in the list selects it but its Run details sit at the top of the
// right column, out of view - nothing visibly happens.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-379.mjs [shot suffix]
// Needs a project with many runs ("QA run details" after the QA-214-218 probes has 50+).
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const suffix = process.argv[2] ?? '';
const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const p = (await invoke('get_all_projects')).find((x) => x.name === 'QA run details');
await page.goto(new URL(`/projects/${p.id}?tab=actions&sub=history`, page.url()).href);
await page.getByText('Local run history').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(3000);
const rows = page.locator('main button').filter({ hasText: /Duration/ });
const n = await rows.count();
console.log('run rows in the list:', n);
const target = rows.nth(Math.min(n - 1, 25));
await target.scrollIntoViewIfNeeded();
await page.waitForTimeout(500);
const before = await page.evaluate(() => document.querySelector('main').scrollTop);
await target.click();
await page.waitForTimeout(3000);
const info = await page.evaluate(() => {
  const h = [...document.querySelectorAll('main *')].find((e) => e.children.length === 0 && e.textContent.trim() === 'Run details');
  const r = h?.getBoundingClientRect();
  return { detailsHeadingTop: r && Math.round(r.top), viewportH: innerHeight, mainScrollTop: document.querySelector('main').scrollTop };
});
console.log('scrollTop before click', before, '| after', JSON.stringify(info), info.detailsHeadingTop !== undefined && (info.detailsHeadingTop < 0 || info.detailsHeadingTop > info.viewportH) ? '=> Run details is OFF SCREEN after the click' : '=> Run details visible');
console.log('shot', await app.shot(`QA-379-before-history-click-details-off-screen${suffix}`));
await app.done();
