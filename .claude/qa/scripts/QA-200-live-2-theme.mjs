// QA-200 live 2: Settings > Theme: scan red text, then destructive buttons at rest and hover, in both themes.
import { connect, setTheme, go, scan, report, measure, shot } from './QA-200-live-lib.mjs';
const app = await connect(); const { page } = app;
await page.locator('main').first().waitFor({ timeout: 60000 });
await go(page, '/settings/theme');
await page.waitForTimeout(2000);
const names = await page.evaluate(() => [...document.querySelectorAll('main button, main [data-slot="badge"], main [role="tab"]')].map((b) => b.innerText.trim().replace(/\s+/g, ' ').slice(0, 30)).filter(Boolean));
console.log('controls:', names.join(' | '));
for (const dark of [true, false]) {
  const t = dark ? 'dark ' : 'light';
  await setTheme(page, dark);
  const els = page.locator('main').locator('button, [data-slot="badge"]').filter({ hasText: /destructive|error|delete/i });
  console.log(t, 'destructive-ish controls', await els.count());
  for (let i = 0; i < (await els.count()); i++) {
    const el = els.nth(i);
    await el.scrollIntoViewIfNeeded();
    await page.mouse.move(0, 0); await page.waitForTimeout(250);
    report(t + ' rest ', [await measure(el)]);
    await el.hover(); await page.waitForTimeout(400);
    report(t + ' hover', [await measure(el)]);
  }
  await page.mouse.move(0, 0);
  report(t + ' scan ', await scan(page));
  await shot(page, `QA-200-after-settings-theme-${dark ? 'dark' : 'light'}`);
}
await app.done();
