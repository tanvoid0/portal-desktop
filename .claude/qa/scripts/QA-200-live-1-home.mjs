// QA-200 live 1: home page in both themes, every red text / red surface on screen.
import { connect, setTheme, go, scan, report, shot } from './QA-200-live-lib.mjs';
const app = await connect(); const { page } = app;
await page.setViewportSize({ width: 1280, height: 800 });
await page.locator('main').first().waitFor({ timeout: 120000 });
await page.waitForTimeout(4000);
const notNow = page.getByRole('button', { name: 'Not now' });
if (await notNow.isVisible().catch(() => false)) await notNow.click();
console.log('url', page.url(), 'html class', await page.evaluate(() => document.documentElement.className), 'stored', await page.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => /theme/i.test(k)))));
for (const dark of [true, false]) { await setTheme(page, dark); report(dark ? 'dark ' : 'light', await scan(page)); await shot(page, `QA-200-after-home-${dark ? 'dark' : 'light'}`); }
await app.done();
