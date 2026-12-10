// Runs a fixture item from the Actions catalog and reports the failure card (QA-215, QA-332) and the Last run card
// (QA-333): text, <code> parts, whether the page scrolls sideways, at the given viewport sizes.
//   (from D:\projects\portal-desktop)
//   CDP_PORT=9223 node .claude/qa/scripts/QA-215-332-333-run.mjs "<project>" "<item title>" <shot prefix> [WxH ...]
// e.g. ... "QA run details" "QA CI" QA-215-after-ci 1280x800 1024x600
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const [projectName, title, prefix, ...sizes] = process.argv.slice(2);
const viewports = (sizes.length ? sizes : ['1280x800']).map((s) => s.split('x').map(Number));
const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const project = (await invoke('get_all_projects')).find((p) => p.name === projectName);
if (!project) throw new Error(`no project ${projectName}`);
await page.goto(new URL(`/projects/${project.id}?tab=actions&sub=catalog`, page.url()).href);
const t = page.locator('main').getByText(title, { exact: true }).filter({ visible: true }).first();
await t.waitFor({ timeout: 60000 });
await page.waitForTimeout(800);
await t.locator('xpath=ancestor::*[.//button[normalize-space()="Run"]][1]').getByRole('button', { name: 'Run', exact: true }).click();
console.log(`clicked Run on "${title}"`);
// The run finishes into either the failure card or the Last run card (a run refused before it started).
const card = page.locator('main').getByRole('button', { name: /Diagnose/ }).or(page.locator('main').getByText('Last run', { exact: true }));
await card.first().waitFor({ timeout: 120000 });
await page.waitForTimeout(2500);

async function report(label) {
  const info = await page.evaluate(() => {
    const main = document.querySelector('main');
    const cards = [...main.querySelectorAll('[data-slot="card"]')];
    const fail = cards.find((c) => /Diagnose/.test(c.textContent)) ?? cards.find((c) => /Last run/.test(c.textContent));
    return {
      cardText: fail ? fail.innerText.replace(/\n+/g, ' | ') : null,
      codes: fail ? [...fail.querySelectorAll('code')].map((c) => c.textContent + (c.getBoundingClientRect().height > 24 ? ' [WRAPS]' : '')) : [],
      rawBackticks: fail ? (fail.innerText.match(/`/g) ?? []).length : 0,
      badge: fail ? [...fail.querySelectorAll('[data-slot="badge"]')].map((b) => b.textContent.trim()) : [],
      mainScrollsX: main.scrollWidth > main.clientWidth + 1,
      docScrollsX: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      mainSW: main.scrollWidth,
      mainCW: main.clientWidth,
      overflowing: fail ? [...fail.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible' && e.tagName !== 'CODE').map((e) => e.tagName + '.' + (e.className || '').toString().slice(0, 40) + ` sw=${e.scrollWidth} cw=${e.clientWidth}`) : [],
    };
  });
  console.log(`--- ${label}`);
  console.log(JSON.stringify(info, null, 1));
}

for (const [w, h] of viewports) {
  await page.setViewportSize({ width: w, height: h });
  await page.waitForTimeout(1200);
  await report(`${w}x${h}`);
  await page.locator('main').getByText('(exit').first().scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(400);
  console.log('shot', await app.shot(`${prefix}-${w}`));
}
await page.setViewportSize({ width: 1280, height: 800 });
await app.done();
