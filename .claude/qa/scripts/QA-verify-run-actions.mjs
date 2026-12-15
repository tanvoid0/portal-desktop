// Runs catalog entries of a QA Verify project from Actions > Catalog, one after another, waiting for each to finish.
//   node .claude/qa/scripts/QA-verify-run-actions.mjs <projectId> "<card title>" ["<card title>" ...]
// A workflow card is run by its title too (e.g. "QA Flow"). Prints the History tab text after each. No shots.
import { open } from './app.mjs';
const [id, ...titles] = process.argv.slice(2);
const app = await open(`projects/${id}?tab=actions`);
const { page } = app;
await page.getByText('Install Dependencies').first().waitFor({ timeout: 60000 });
await page.getByText('Typecheck, Lint').first().waitFor({ timeout: 100 }).catch(() => {});
await page.waitForTimeout(4500);
for (const title of titles) {
  const card = page.locator('[data-slot="card"], div').filter({ has: page.getByText(title, { exact: true }) }).filter({ has: page.getByRole('button', { name: /^Run/ }) }).last();
  const btn = card.getByRole('button', { name: /^Run/ }).first();
  console.log('run', title, 'button found:', await btn.count());
  await btn.click();
  await page.waitForTimeout(6000);
  const hist = await page.getByRole('tab', { name: /^History/ }).innerText().catch(() => '?');
  console.log('  history tab now:', hist.replace(/\s+/g, ' '));
}
await app.done();
