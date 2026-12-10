// QA-217/218 in the project Actions > History pane (rail + Run details) at narrow/wide windows, plus the copy buttons.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-217-218-history-pane.mjs [dark]
// Needs a finished run in "QA run details long path" (run QA Mix Fail there first).
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const dark = process.argv[2] === 'dark';
const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const p = (await invoke('get_all_projects')).find((x) => x.name === 'QA run details long path');
await page.goto(new URL(`/projects/${p.id}?tab=actions&sub=history`, page.url()).href);
await page.getByText('Local run history').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(2500);
if (dark) await page.evaluate(() => document.documentElement.classList.add('dark'));
const rows = page.locator('main button').filter({ hasText: 'node mix.js' });
await rows.first().waitFor({ timeout: 60000 });
await rows.first().click();
await page.getByText('Run details').first().waitFor({ timeout: 30000 });
await page.waitForTimeout(2500);

for (const [w, h] of [[1024, 600], [1280, 800], [1920, 1080]]) {
  await page.setViewportSize({ width: w, height: h });
  await page.waitForTimeout(1200);
  const info = await page.evaluate(() => {
    const main = document.querySelector('main');
    const desc = [...main.querySelectorAll('[data-slot="card-description"]')].find((e) => e.textContent.includes('project-qa-long-path'));
    const r = desc?.getBoundingClientRect();
    return {
      pathLineHeight: r && Math.round(r.height),
      pathLineWidth: r && Math.round(r.width),
      pathTruncated: desc && desc.scrollWidth > desc.clientWidth,
      pathTitleSet: !!desc?.getAttribute('title'),
      sideways: main.scrollWidth > main.clientWidth + 1 || document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      buttons: [...main.querySelectorAll('button')].map((b) => b.textContent.trim()).filter((t) => /^(Re-run|Run in terminal|Copy command|Copy output)$/.test(t)),
    };
  });
  console.log(`${w}x${h}`, JSON.stringify(info));
  console.log('shot', await app.shot(`QA-217-after-history-pane-long-path-${w}${dark ? '-dark' : ''}`));
}
await page.setViewportSize({ width: 1280, height: 800 });
// copy buttons: feedback
for (const label of ['Copy command', 'Copy output']) {
  await page.getByRole('button', { name: label }).click();
  await page.waitForTimeout(500);
  console.log(`${label} ->`, JSON.stringify((await page.locator('div[aria-live="polite"][aria-label="Notifications"]').innerText()).replace(/\n+/g, ' | ')));
  await page.waitForTimeout(1200);
}
await page.getByRole('button', { name: 'Copy command' }).hover();
await page.waitForTimeout(1200);
console.log('tooltip attr:', await page.getByRole('button', { name: 'Copy command' }).getAttribute('title'));
if (dark) await page.evaluate(() => document.documentElement.classList.remove('dark'));
await app.done();
