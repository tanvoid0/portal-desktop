// QA-097 verify: 6 cold (full) loads of /sdk, timing until the overview and the sidebar are filled.
// Gives each load up to 60s; "never" is the bug.
import { open } from './app.mjs';

const app = await open('sdk');
const { page } = app;
const origin = new URL(page.url()).origin;
for (let i = 1; i <= 6; i++) {
  await page.goto(`${origin}/sdk`);
  const t0 = Date.now();
  const done = await page
    .waitForFunction(
      () => document.body.innerText.includes('Quick Navigation') && !/Loading SDK data|Loading SDKs/.test(document.body.innerText),
      null,
      { timeout: 60000 }
    )
    .then(() => true)
    .catch(() => false);
  console.log(`load ${i}: ${done ? 'loaded' : 'STILL LOADING'} after ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (i === 1 || !done) console.log(await app.shot(`QA-097-after-cold-load-${done ? 'ok' : 'stuck'}`));
}
await app.done();
