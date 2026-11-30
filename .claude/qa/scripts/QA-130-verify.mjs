// Run one action (or the CI workflow) on the QA Actions App fixture and sample what the UI says.
// node QA-130-verify.mjs "<card title>" <seconds> <shot-prefix> [projectId]
import { open } from './app.mjs';

const [card = 'Test', seconds = '20', prefix = 'QA-130-after', id = '1'] = process.argv.slice(2);
const app = await open(`projects/${id}?tab=actions`);
const { page } = app;
const heading = page.locator('main').getByText(card, { exact: true }).filter({ visible: true }).last();
await heading.waitFor({ timeout: 45000 });
const t0 = Date.now();
// the nearest ancestor that holds a Run button
const box = heading.locator('xpath=ancestor::*[.//button[normalize-space()="Run"]][1]');
await box.getByRole('button', { name: 'Run', exact: true }).click();
const mainText = async () => (await page.locator('main').innerText()).replace(/\n+/g, ' | ');
const marks = [1.5, 5, 9, Number(seconds)];
for (const [i, at] of marks.entries()) {
  await page.waitForTimeout(Math.max(0, at * 1000 - (Date.now() - t0)));
  const text = await mainText();
  console.log(`--- t=${at}s url=${page.url().split('1420')[1]}`);
  console.log(text.slice(text.indexOf('Actions | Smart') + 1).slice(0, 1400));
  console.log('toasts:', await page.locator('[role=alert]').allInnerTexts());
  console.log(await app.shot(`${prefix}-t${i}`));
}
await app.done();
