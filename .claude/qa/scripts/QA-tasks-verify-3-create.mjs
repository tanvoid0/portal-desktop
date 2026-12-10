// Tasks verify 3: create two fixtures through the New Task form on instance 2 (CDP :9223):
// "QA verify B" (plain) and "QA verify A" (project picked via the searchable combobox, two tags, blocked by B via TaskPicker).
// Shots: QA-297-after-project-picker-search, QA-296-after-task-picker-open.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-tasks-verify-3-create.mjs
process.env.CDP_PORT ??= '9223';
process.env.CDP_TIMEOUT ??= '30000';
const { open } = await import('./app.mjs');
const app = await open('tasks/create');
const { page } = app;
const vshot = (name) => page.screenshot({ path: new URL(`../shots/${name}.png`, import.meta.url).pathname.replace(/^\//, '') });
await page.locator('#title').waitFor({ timeout: 60000 });
const submit = () => page.locator('main').getByRole('button', { name: /^(create|save|add)( task)?$/i }).first();

// ---- A (B = task #690 was created by the first run of this script)
await page.goto(new URL('/tasks/create', page.url()).href);
await page.locator('#title').waitFor({ timeout: 60000 });
await page.waitForTimeout(1500);
await page.fill('#title', 'QA verify A');
// project combobox
const proj = page.locator('#project');
console.log('project trigger text:', JSON.stringify((await proj.innerText()).trim()));
await proj.click();
await page.waitForTimeout(500);
for (let i = 0; i < 10; i++) { console.log(`picker t+${i}s options=${await page.getByRole('option').count()} loadingText=${await page.getByText(/loading/i).count()}`); if (i === 0) await vshot('QA-297-after-project-picker-open-while-loading'); await page.waitForTimeout(1000); }
await vshot('QA-297-after-project-picker-open');
await page.getByPlaceholder('Search projects by name or folder…').fill('portal_d');
await page.waitForTimeout(500);
const opts = await page.getByRole('option').allInnerTexts();
console.log('project options for "portal_d":', JSON.stringify(opts.map((o) => o.replace(/\s+/g, ' ')).slice(0, 6)));
await vshot('QA-297-after-project-picker-search');
await page.getByRole('option').filter({ hasText: /portal_desktop/ }).first().click();
await page.waitForTimeout(400);
console.log('project trigger after pick:', JSON.stringify((await proj.innerText()).trim()));
// tags
const tag = page.getByPlaceholder('Add a tag...');
for (const t of ['qa-tag', 'qa-keep']) { await tag.fill(t); await tag.press('Enter'); }
console.log('remove button names:', JSON.stringify(await page.locator('button[aria-label^="Remove tag"]').evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label') + '|title=' + b.getAttribute('title')))));
console.log('add tag button name:', JSON.stringify(await page.locator('button[aria-label="Add tag"]').count()));
// advanced
await page.locator('[data-collapsible-trigger]').filter({ hasText: /Advanced Settings \(optional\)/ }).click();
await page.waitForTimeout(500);
console.log('labels:', JSON.stringify(await page.locator('label').allInnerTexts()));
const pickers = page.locator('#blockedBy');
console.log('task pickers:', await pickers.count());
await pickers.first().scrollIntoViewIfNeeded();
await pickers.first().click();
await page.waitForTimeout(600);
console.log('task picker options:', await page.getByRole('option').count());
await page.getByPlaceholder('Search tasks by title…').fill('QA verify B');
await page.waitForTimeout(500);
console.log('task picker search results:', JSON.stringify((await page.getByRole('option').allInnerTexts()).map((o) => o.replace(/\s+/g, ' '))));
await vshot('QA-296-after-task-picker-open');
await page.getByRole('option').filter({ hasText: /QA verify B/ }).first().click();
await page.keyboard.press('Escape');
await page.waitForTimeout(400);
await vshot('QA-296-after-task-picker-chosen');
await submit().click();
await page.waitForTimeout(3000);
console.log('after create A url', page.url());
await app.done();
