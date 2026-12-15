// QA-202 + QA-231 in the dark theme: workflow rail, removed badge, muted folder name. Switches back to light after.
import { open } from './app.mjs';
const app = await open('pipeline-runs');
const { page } = app;
await page.locator('main h1').first().waitFor({ timeout: 45000 });
await page.getByText('qa-verify-gone-one').first().waitFor({ timeout: 30000 });
const isDark = () => page.evaluate(() => document.documentElement.classList.contains('dark'));
const pick = async (name) => { await page.getByRole('button', { name: 'Toggle theme' }).click(); await page.getByRole('menuitem', { name }).click(); await page.waitForTimeout(800); };
const start = await isDark();
await pick(/^Dark/);
console.log('dark now:', await isDark());
console.log('shot', await app.shot('QA-231-after-removed-runs-really-dark'));
console.log('shot', await app.shot('QA-202-after-workflow-group-really-dark'));
await pick(start ? /^Dark/ : /^Light/);
console.log('restored to start theme:', (await isDark()) === start);
await app.done();
