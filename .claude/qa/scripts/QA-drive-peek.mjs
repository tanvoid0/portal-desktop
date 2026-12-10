// Peek at the current window without navigating (CDP :CDP_PORT). Writes the shot to the path in argv[2].
import './app.mjs';
const { chromium } = await import('@playwright/test');
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.CDP_PORT ?? '9223'}`, { timeout: 5000 });
const page = browser.contexts()[0].pages()[0];
console.log('url', page.url());
console.log((await page.locator('body').innerText()).slice(0, 600).replace(/\n+/g, ' | '));
await page.screenshot({ path: process.argv[2] });
await browser.close();
