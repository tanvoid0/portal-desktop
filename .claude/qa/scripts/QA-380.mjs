// QA-380 repro: a project with a long folder path squeezes its NAME in the project header ("QA run d...") while the path chip keeps its width.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-380.mjs [shot suffix]
// Needs the fixture project "QA run details long path" (QA-214-218-setup.mjs).
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const suffix = process.argv[2] ?? '';
const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const p = (await invoke('get_all_projects')).find((x) => x.name === 'QA run details long path');
await page.goto(new URL(`/projects/${p.id}`, page.url()).href);
await page.getByText('How to run this').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(1500);
for (const [w, h] of [[1024, 600], [1280, 800]]) {
  await page.setViewportSize({ width: w, height: h });
  await page.waitForTimeout(1000);
  const info = await page.evaluate(() => {
    const h1 = [...document.querySelectorAll('main h1, main h2')].find((e) => /QA run details/.test(e.textContent));
    return h1 && { text: h1.textContent.trim(), clientW: h1.clientWidth, scrollW: h1.scrollWidth, truncated: h1.scrollWidth > h1.clientWidth };
  });
  console.log(`${w}x${h}`, JSON.stringify(info));
  console.log('shot', await app.shot(`QA-380-before-project-name-squeezed-by-long-path-${w}${suffix}`));
}
await page.setViewportSize({ width: 1280, height: 800 });
await app.done();
