// Regression: Run on a project -> Running / View output / Stop; View output shows the ticks; Stop ends it.
import { open } from './app.mjs';
const app = await open('projects/278');
const { page } = app;
await page.getByText('QA Run A', { exact: true }).first().waitFor({ timeout: 20000 });
await page.waitForTimeout(2000);
await page.getByRole('button', { name: 'Run', exact: true }).first().click();
await page.waitForTimeout(3000);
const t = await page.locator('main').innerText();
console.log('state words:', ['Running', 'View output', 'Stop'].map((w) => `${w}:${t.includes(w)}`).join(' '));
await page.getByRole('button', { name: 'View output' }).click();
await page.waitForTimeout(3000);
const out = await page.locator('body').innerText();
console.log('output shows ticks:', /tick \d+ from qa-run-a/.test(out), (out.match(/tick \d+ from qa-run-a/g) || []).slice(-2));
console.log('shot', await app.shot('sweep-project-run-view-output-after-merge'));
await page.keyboard.press('Escape');
await page.waitForTimeout(500);
await page.getByRole('button', { name: 'Stop', exact: true }).first().click();
await page.waitForTimeout(800);
const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog')).first();
if (await dlg.count()) { console.log('stop confirm:', (await dlg.innerText()).replace(/\s+/g, ' ')); await dlg.getByRole('button', { name: 'Stop', exact: true }).click(); }
await page.waitForTimeout(2500);
const t2 = await page.locator('main').innerText();
console.log('after Stop: Running shown:', /\bRunning\b/.test(t2), '| Run button back:', await page.getByRole('button', { name: 'Run', exact: true }).count());
await app.done();
