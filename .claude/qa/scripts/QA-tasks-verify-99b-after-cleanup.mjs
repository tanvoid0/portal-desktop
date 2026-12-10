// Tasks verify cleanup check: no QA fixture left in Archive/board and the counts are back to 45 open / 56 archived. Read-only.
process.env.CDP_PORT ??= '9223';
process.env.CDP_TIMEOUT ??= '30000';
const { open } = await import('./app.mjs');
const app = await open('tasks');
const { page } = app;
await page.locator('main').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(6000);
await page.locator('main').getByText('Archive', { exact: true }).first().click();
await page.waitForTimeout(3000);
console.log('url', page.url());
console.log('QA verify in Archive view:', await page.locator('main').getByText(/QA verify/).count());
const badge = await page.evaluate(() => [...document.querySelectorAll('a[href="/tasks"] [title]')].map((e) => e.getAttribute('title')));
console.log('nav badge titles:', JSON.stringify(badge));
await app.done();
