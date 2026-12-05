// QA-277: /settings/learning at the window's own size, 1024x600 and 1920x1080. Prints the visible text and saves shots.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-277-live.mjs
import { open } from './app.mjs';
const app = await open('settings/learning');
const { page } = app;
await page.waitForTimeout(3500);
const orig = await page.evaluate(() => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio }));
console.log('window', JSON.stringify(orig));
console.log((await page.locator('main').innerText()).slice(0, 5000));
console.log('shot', await app.shot('QA-277-after-learning-default'));
for (const [w, h, tag] of [[1024, 600, '1024x600'], [1920, 1080, '1920x1080']]) {
  await page.setViewportSize({ width: w, height: h });
  await page.waitForTimeout(800);
  console.log('shot', await app.shot(`QA-277-after-learning-${tag}`));
}
await page.setViewportSize({ width: orig.w, height: orig.h });
await app.done();
