// QA-131 verify: node QA-131-verify.mjs <projectId> before|after — git card + Re-detect.
import { open } from './app.mjs';
const [id = '5', phase = 'before'] = process.argv.slice(2);
const app = await open(`projects/${id}`);
const { page } = app;
await page.getByText(/not a git repository|Branch|master|main/).first().waitFor({ timeout: 45000 });
await page.waitForTimeout(2500);
const main = async () => (await page.locator('main').innerText()).split(String.fromCharCode(10)).filter(Boolean).join(' | ');
console.log('BEFORE CLICK', (await main()).slice(0, 700));
console.log(await app.shot(`QA-131-after-${phase}-redetect`));
if (phase === 'after') {
  await page.getByRole('button', { name: 'Re-detect' }).first().click();
  await page.waitForTimeout(5000);
  console.log('AFTER CLICK', (await main()).slice(0, 700));
  console.log('toasts', await page.locator('[role=alert]').allInnerTexts());
  console.log(await app.shot('QA-131-after-redetect-result'));
}
await app.done();
