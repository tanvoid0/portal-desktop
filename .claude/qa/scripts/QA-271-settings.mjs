import { open } from './app.mjs';
const level = process.argv[2]; // Fast | Light | Medium | Deep | -
const app = await open('settings/learning'); const p = app.page;
await p.waitForTimeout(3500);
await app.shot('sweep-settings-learning-' + (level ?? 'view'));
if (level && level !== '-') {
  const combo = p.locator('[role=combobox]').first();
  console.log('combos', await p.locator('[role=combobox]').count());
  await combo.click(); await p.waitForTimeout(400);
  console.log('options', await p.locator('[role=option]').allInnerTexts());
  await p.getByRole('option', { name: new RegExp(level, 'i') }).first().click();
  await p.waitForTimeout(1200);
  await app.shot('sweep-settings-learning-set-' + level.toLowerCase());
}
console.log((await p.locator('body').innerText()).slice(1500, 4500));
await app.done();
