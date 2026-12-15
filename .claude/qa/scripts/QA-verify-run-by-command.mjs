// Runs the catalog card whose command text matches exactly, then prints newest history rows. No shot.
//   node .claude/qa/scripts/QA-verify-run-by-command.mjs <projectId> "<command text>"
import { open } from './app.mjs';
const [id, cmd] = process.argv.slice(2);
const app = await open(`projects/${id}?tab=actions`);
const { page } = app;
await page.getByText('Install Dependencies').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(5000);
const code = page.getByText(cmd, { exact: true });
console.log('command matches:', await code.count(), '(clicking the last match)');
const card = code.last().locator('xpath=ancestor::div[.//button[contains(., "Run")]][1]');
console.log('card text:', (await card.innerText()).replace(/\s+/g, ' ').slice(0, 200));
await card.getByRole('button', { name: /^Run/ }).first().click();
await page.waitForTimeout(8000);
await page.getByRole('tab', { name: /^History/ }).click().catch(() => {});
await page.waitForTimeout(2000);
console.log((await page.locator('main').innerText()).split('\n').map((s) => s.trim()).filter(Boolean).join(' | ').slice(300, 1100));
await app.done();
