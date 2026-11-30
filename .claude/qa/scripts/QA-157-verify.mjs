// QA-157 verify (and UX-021): pick a source that sits below Portal's own long table list, pick its
// table, the result pane must stay on screen. node QA-157-verify.mjs <absolute path to a QA .db file>
import { open } from './app.mjs';

const dbPath = process.argv[2];
const app = await open('database');
const { page } = app;
await page.getByText('Database Explorer').first().waitFor({ timeout: 45000 });
await page.evaluate((path) => window.__TAURI_INTERNALS__.invoke('db_open_sqlite', { path }), dbPath);
await page.reload();
const source = page.locator('aside').getByText('qa-fixture.db').first();
await source.waitFor({ state: 'attached', timeout: 45000 });
await page.waitForTimeout(3000);
const scroll = () =>
  page.evaluate(() => {
    const aside = document.querySelector('main aside');
    const scrollers = [...document.querySelectorAll('*')].filter((e) => e.scrollTop > 0).map((e) => `${e.tagName}:${Math.round(e.scrollTop)}`);
    return { aside: aside && [aside.scrollHeight, aside.clientHeight], scrolled: scrollers };
  });
console.log('subtitle:', (await page.locator('main').innerText()).split(String.fromCharCode(10)).slice(0, 5).join(' / '));
console.log('layout', JSON.stringify(await scroll()));
await source.scrollIntoViewIfNeeded();
await source.click();
const table = page.locator('aside').getByText('qa_items').first();
await table.scrollIntoViewIfNeeded();
await table.click();
await page.getByRole('table').first().waitFor({ timeout: 15000 });
await page.waitForTimeout(1500);
const box = await page.getByRole('table').first().boundingBox();
console.log('grid top y =', Math.round(box.y), '| viewport h =', await page.evaluate(() => innerHeight), '| on screen:', box.y >= 0 && box.y < (await page.evaluate(() => innerHeight)));
console.log('after select', JSON.stringify(await scroll()));
console.log(await app.shot('QA-157-after-table-selected'));
await app.done();
