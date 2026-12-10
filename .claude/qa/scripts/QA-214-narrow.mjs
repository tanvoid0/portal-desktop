// QA-214 at narrow/wide windows: the Overview Test row with Failed + View output + Run + Edit, and the failure line.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-214-narrow.mjs
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const p = (await invoke('get_all_projects')).find((x) => x.name === 'QA run details');
await page.goto(new URL(`/projects/${p.id}`, page.url()).href);
await page.getByText('How to run this').first().waitFor({ timeout: 30000 });
await page.waitForTimeout(1500);
const row = () => page.locator('main').getByText('Test', { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"space-y-1")][1]');
await row().getByRole('button', { name: 'Run', exact: true }).click();
await page.locator('div[aria-live="polite"][aria-label="Notifications"]').getByText('Test failed').waitFor({ timeout: 90000 });
await page.waitForTimeout(9500); // toast gone, row state remains
for (const [w, h] of [[1024, 600], [1920, 1080]]) {
  await page.setViewportSize({ width: w, height: h });
  await page.waitForTimeout(1200);
  const info = await page.evaluate(() => {
    const main = document.querySelector('main');
    const r = [...main.querySelectorAll('div')].find((d) => /Test — checks/.test(d.textContent) && d.className.includes('space-y-1'));
    const buttons = r ? [...r.querySelectorAll('button')].map((b) => ({ t: (b.textContent.trim() || b.getAttribute('aria-label')), right: Math.round(b.getBoundingClientRect().right) })) : [];
    return { sideways: main.scrollWidth > main.clientWidth + 1, rowRight: r && Math.round(r.getBoundingClientRect().right), buttons };
  });
  console.log(`${w}x${h}`, JSON.stringify(info));
  await row().scrollIntoViewIfNeeded();
  console.log('shot', await app.shot(`QA-214-after-failed-row-${w}`));
}
await page.setViewportSize({ width: 1280, height: 800 });
await app.done();
