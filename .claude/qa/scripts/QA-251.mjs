// QA-251: at 800-1100px wide the Database page leaves ~215-440px for the Mongo pane.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-251.mjs
// Emulates the viewport over CDP (the real window is not resized) and clears the override at the end.
import { open } from './app.mjs';
import { ensureFixture } from './mongo-fixture.mjs';

await ensureFixture();
const app = await open('database');
const p = app.page;
const cdp = await p.context().newCDPSession(p);
const aside = p.locator('aside');
await aside.getByRole('button', { name: 'portal_qa_scratch', exact: true }).first().click();
await aside.getByRole('button', { name: 'qa_docs', exact: true }).first().click();
await p.waitForTimeout(1000);
await p.getByRole('tabpanel', { name: 'Data' }).locator('button.font-mono').nth(5).click();

for (const [w, h, tag] of [[800, 640, 'narrow-800'], [1024, 600, 'min-1024x600'], [1280, 800, 'default-1280']]) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await p.waitForTimeout(700);
  const m = await p.evaluate(() => {
    const w = (el) => Math.round(el.getBoundingClientRect().width);
    const s = document.querySelector('section');
    const f = s.querySelector('input');
    const t = s.querySelector('textarea');
    return { section: w(s), filterInput: f && w(f), jsonEditor: t && w(t), pageScrollsSideways: document.documentElement.scrollWidth > innerWidth };
  });
  console.log(`${w}x${h}:`, JSON.stringify(m));
  if (w === 800) console.log(await app.shot('QA-251-before-pane-narrow-800'));
  if (w === 1024) console.log(await app.shot('QA-251-before-pane-min-1024x600'));
}
await cdp.send('Emulation.clearDeviceMetricsOverride');
await app.done();
