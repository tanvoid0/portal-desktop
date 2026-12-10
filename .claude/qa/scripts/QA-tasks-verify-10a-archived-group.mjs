// Tasks verify 10a (QA-297): is there an "Archived" group in the New Task project picker? Read-only, nothing saved.
process.env.CDP_PORT ??= '9223';
process.env.CDP_TIMEOUT ??= '30000';
const { open } = await import('./app.mjs');
const app = await open('tasks/create');
const { page } = app;
await page.locator('#title').waitFor({ timeout: 60000 });
await page.locator('#project').click();
for (let i = 0; i < 40 && (await page.getByRole('option').count()) < 2; i++) await page.waitForTimeout(1000);
const groups = await page.evaluate(() => [...document.querySelectorAll('[role="group"]')].map((g) => ({ heading: (g.querySelector('[cmdk-group-heading], [data-slot="command-group-heading"]')?.textContent || g.firstElementChild?.textContent || '').trim().slice(0, 30), items: g.querySelectorAll('[role="option"]').length })));
console.log('groups:', JSON.stringify(groups));
const list = page.locator('[role="listbox"]');
await list.evaluate((e) => e.scrollTo(0, e.scrollHeight));
await page.waitForTimeout(500);
await page.screenshot({ path: new URL('../shots/QA-297-after-project-picker-bottom-of-list.png', import.meta.url).pathname.replace(/^\//, '') });
await page.keyboard.press('Escape');
await app.done();
