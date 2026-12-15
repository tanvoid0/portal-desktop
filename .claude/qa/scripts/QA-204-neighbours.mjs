// QA-204 regression sweep: PageHeader title not cut by its description on other pages at 1024x600 and 1280x800. No shots.
//   node .claude/qa/scripts/QA-204-neighbours.mjs
import { open } from './app.mjs';
const routes = ['projects', 'projects/audit', 'projects/sync', 'projects/create', 'logs', 'notifications', 'github', 'devices', 'documents', 'database', 'sdk', 'sdk/managers', 'sdk/services', 'sdk/versions', 'automation/workflows', 'ai/logs', 'deployments/new', 'tasks', 'pipeline-runs'];
const app = await open('projects');
const { page } = app;
for (const [w, h] of [[1024, 600], [1280, 800]]) {
  await page.setViewportSize({ width: w, height: h });
  for (const r of routes) {
    await page.goto(new URL('/' + r, page.url()).href);
    await page.locator('main h1').first().waitFor({ timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(700);
    const t = await page.evaluate(() => { const e = document.querySelector('main h1'); return e ? { text: e.textContent.trim().slice(0, 40), visible: e.clientWidth, needed: e.scrollWidth } : null; });
    console.log(`${w}x${h} ${r.padEnd(22)}`, t ? `${JSON.stringify(t.text)} ${t.visible}/${t.needed} ${t.needed > t.visible + 1 ? 'TRUNCATED' : 'ok'}` : 'no h1');
  }
}
await app.done();
