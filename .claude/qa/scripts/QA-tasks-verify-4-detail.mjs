// Tasks verify 4: detail page of fixture "QA verify A" (#691): Edit goes to the full form, Ctrl+E, Quick Actions names,
// status move toast + Undo from the Quick Action. Instance 2 only (CDP :9223).
//   CDP_PORT=9223 node .claude/qa/scripts/QA-tasks-verify-4-detail.mjs
process.env.CDP_PORT ??= '9223';
process.env.CDP_TIMEOUT ??= '30000';
const { open } = await import('./app.mjs');
const ID = process.env.QA_TASK_ID ?? '691';
const app = await open(`tasks/${ID}`);
const { page } = app;
const vshot = (name) => page.screenshot({ path: new URL(`../shots/${name}.png`, import.meta.url).pathname.replace(/^\//, '') });
await page.locator('main h1, main h2').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(2500);
console.log('title region:', JSON.stringify((await page.locator('main').innerText()).replace(/\n+/g, ' | ').slice(0, 1200)));
console.log('buttons in main:', JSON.stringify(await page.locator('main button').evaluateAll((bs) => bs.filter((b) => b.offsetParent).map((b) => (b.getAttribute('aria-label') || b.innerText || b.title || '?').trim().replace(/\s+/g, ' ')))));
await vshot('QA-225-after-task-detail-header');
// Edit (header)
const editBtn = page.locator('main').getByRole('button', { name: /^Edit$/ }).first();
console.log('header Edit buttons:', await editBtn.count(), '| "Edit Task" buttons:', await page.getByRole('button', { name: /Edit Task/ }).count());
await editBtn.click();
await page.waitForTimeout(2000);
console.log('after header Edit ->', page.url());
console.log('edit form fields present:', JSON.stringify(await page.evaluate(() => ({ title: !!document.querySelector('#title'), project: !!document.querySelector('#project'), tags: !!document.querySelector('input[placeholder="Add a tag..."]'), assignee: !!document.querySelector('#assignee'), est: !!document.querySelector('#estimatedTime'), actual: !!document.querySelector('#actualTime') }))));
await vshot('QA-225-after-edit-opens-full-form');
// Cancel -> back to detail?
await page.getByRole('button', { name: /^Cancel$/ }).first().click();
await page.waitForTimeout(1500);
console.log('after Cancel ->', page.url());
// Ctrl+E
await page.locator('main').click({ position: { x: 5, y: 5 } }).catch(() => {});
await page.keyboard.press('Control+e');
await page.waitForTimeout(2000);
console.log('after Ctrl+E ->', page.url());
await page.goBack(); await page.waitForTimeout(1500);
console.log('after back ->', page.url());
await app.done();
