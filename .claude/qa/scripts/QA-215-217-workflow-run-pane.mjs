// Run details of a workflow step (the QA CI run: step graph + output) in Actions > History at narrow and wide windows.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-215-217-workflow-run-pane.mjs
// Needs a finished "QA CI" run in "QA run details" (run it from the Actions catalog first).
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const p = (await invoke('get_all_projects')).find((x) => x.name === 'QA run details');
await page.goto(new URL(`/projects/${p.id}?tab=actions&sub=history`, page.url()).href);
await page.getByText('Local run history').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(3000);
// the QA CI workflow's failing step: `node mix.js 40 1 3`
const row = page.locator('main button').filter({ hasText: 'node mix.js 40 1 3' }).first();
await row.waitFor({ timeout: 60000 });
await row.click();
await page.getByText('Run details').first().waitFor({ timeout: 30000 });
await page.waitForTimeout(2500);
for (const [w, h] of [[1024, 600], [1920, 1080]]) {
  await page.setViewportSize({ width: w, height: h });
  await page.waitForTimeout(1200);
  const info = await page.evaluate(() => {
    const main = document.querySelector('main');
    return {
      sideways: main.scrollWidth > main.clientWidth + 1 || document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      hasTree: /QA Lint/.test(main.innerText) && /QA Mix Fail/.test(main.innerText),
      pres: [...main.querySelectorAll('pre')].map((x) => (x.className.includes('destructive') ? 'error-box' : 'output')),
    };
  });
  console.log(`${w}x${h}`, JSON.stringify(info));
  await page.getByText('Run details').first().scrollIntoViewIfNeeded(); await page.waitForTimeout(500);
  console.log('shot', await app.shot(`QA-215-after-workflow-step-run-details-${w}`));
}
await page.setViewportSize({ width: 1280, height: 800 });
await app.done();
