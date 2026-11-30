// QA-123 verify, step 2 (after the 408): on the SAME loaded Devices page (no reload), click Allow on
// the stale "QA timeout test" card and report what happens.
import { attach } from './attach.mjs';
const a = await attach();
const { page } = a;
console.log('url', page.url());
const card = () => a.text().then((t) => t.slice(t.indexOf('Pairing over the local network'), t.indexOf('Pair a phone |')));
console.log('BEFORE', await card());
console.log(await a.shot('QA-123-after-stale-card-post-timeout'));
const allow = page.locator('main').getByRole('button', { name: 'Allow', exact: true });
if (await allow.count()) {
  await allow.first().click();
  await page.waitForTimeout(1500);
  console.log('toasts', await page.locator('[role=alert]').allInnerTexts());
  console.log('AFTER ', await card());
  console.log(await a.shot('QA-123-after-allow-on-stale-card'));
} else console.log('no Allow button left');
await a.done();
