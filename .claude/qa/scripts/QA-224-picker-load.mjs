// QA-224 side check: how long after a cold load of /tasks/create does the Project picker list projects?
import { open } from './app.mjs';
const app = await open('tasks/create');
const { page } = app;
const t0 = Date.now();
const combo = page.getByRole('combobox').filter({ hasText: 'No project' });
await combo.click();
for (let i = 0; i < 12; i++) {
  const n = await page.getByRole('option').count();
  console.log(`+${Date.now() - t0}ms options=${n}`);
  if (n > 1) break;
  await page.waitForTimeout(500);
}
console.log('first options:', JSON.stringify((await page.getByRole('option').allInnerTexts()).slice(0, 5)));
await page.keyboard.press('Escape');
await app.done();
