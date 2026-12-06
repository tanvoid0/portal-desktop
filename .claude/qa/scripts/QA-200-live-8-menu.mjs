// QA-200 live 8: destructive menu item at rest and focused (/10 light, /20 dark tint) on a project's menu. Menu is closed with Escape.
import { connect, setTheme, go, measure, report, shot } from './QA-200-live-lib.mjs';
const app = await connect(); const { page } = app;
await page.locator('main').first().waitFor({ timeout: 60000 });
await go(page, '/projects'); await page.waitForTimeout(2000);
for (const dark of [true, false]) {
  const t = dark ? 'dark' : 'light';
  await setTheme(page, dark);
  const more = page.locator('main').getByRole('button', { name: /more|actions|options|menu/i }).first();
  await more.click();
  const item = page.locator('[role="menuitem"][data-variant="destructive"]').first();
  await item.waitFor({ timeout: 8000 }); await page.waitForTimeout(400);
  await page.mouse.move(0, 0); await page.waitForTimeout(300);
  report(`${t} menu item rest `, [await measure(item)]);
  await item.hover(); await page.waitForTimeout(400);
  report(`${t} menu item focus`, [await measure(item)]);
  await shot(page, `QA-200-after-destructive-menu-item-${t}`, page.getByRole('menu').first());
  await page.keyboard.press('Escape'); await page.waitForTimeout(500);
}
await app.done();
