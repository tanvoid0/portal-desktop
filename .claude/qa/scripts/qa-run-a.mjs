// qa-run-a: open QA Run A (278), click Run, report what the page shows and what the backend has running.
import { open } from './app.mjs';
const app = await open('projects/278');
const { page } = app;
await page.getByText('QA Run A', { exact: true }).first().waitFor({ timeout: 20000 });
await page.waitForTimeout(2000);
const run = page.getByRole('button', { name: 'Run', exact: true }).first();
console.log('Run buttons:', await page.getByRole('button', { name: 'Run', exact: true }).count(), 'enabled:', await run.isEnabled());
await run.click();
await page.waitForTimeout(3500);
console.log((await page.locator('main').innerText()).slice(0, 700));
console.log('shot', await app.shot('QA-282-after-run-a-started-on-project-page'));
await app.done();
