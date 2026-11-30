// QA-192 verify: load the AI providers route 25 times on the current origin; count parse failures.
// Prints no field values (the form can hold a token); the shot is taken only if every field is masked or empty of secrets.
import { open } from './app.mjs';

const app = await open('ai/providers');
const { page } = app;
const origin = new URL(page.url()).origin;
let bad = 0;
for (let i = 1; i <= 25; i++) {
  const before = app.errors.length;
  await page.goto(`${origin}/ai/providers`);
  await page.waitForTimeout(2200);
  const errs = app.errors.slice(before).filter((e) => /AI settings|configuration/i.test(e));
  const stuck = await page.locator('main').getByText(/^Loading(…|\.\.\.)$/).count();
  if (errs.length || stuck) {
    bad++;
    console.log(`load ${i}: errors=${errs.length} stuckLoading=${stuck} ${errs[0]?.slice(0, 160) ?? ''}`);
  }
}
console.log(`${bad}/25 loads failed or still loading; url ${page.url()}`);
const fields = await page.evaluate(() =>
  [...document.querySelectorAll('main input, main textarea')].map((e) => ({ type: e.type, filled: !!e.value, label: e.labels?.[0]?.innerText ?? e.getAttribute('aria-label') ?? e.placeholder }))
);
console.log('fields', JSON.stringify(fields));
const risky = fields.some((f) => f.filled && f.type !== 'password' && /key|token|secret|password/i.test(f.label ?? ''));
if (!risky) console.log(await app.shot('QA-192-after-providers-loaded'));
await app.done();
