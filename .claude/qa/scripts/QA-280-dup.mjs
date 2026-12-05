// QA-280: two projects ("QA Dup A", "QA Dup B") at the same folder; the coder workspace list must show the folder once and stay up.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-280-dup.mjs
import { open } from './app.mjs';
const app = await open('ai/coder');
const { page } = app;
await page.waitForSelector('main textarea', { timeout: 45000 });
for (let i = 0; i < 6; i++) {
  await page.waitForTimeout(1500);
  if (/Something went wrong|Internal Error/.test(await page.locator('body').innerText())) { console.log('FAIL: error card'); break; }
}
const a = await page.getByText('QA Dup A', { exact: true }).count();
const b = await page.getByText('QA Dup B', { exact: true }).count();
console.log('"QA Dup A" rows:', a, ' "QA Dup B" rows:', b, '(want 1 and 0)');
await page.getByText('QA Dup A', { exact: true }).first().scrollIntoViewIfNeeded().catch(() => {});
console.log('shot', await app.shot('QA-280-after-two-projects-one-folder'));
console.log('console errors', app.errors.length, app.errors.slice(0, 3));
console.log(a === 1 && b === 0 && !app.errors.length ? 'PASS' : 'FAIL');
await app.done();
