// Tasks verify 12 (QA-225): Edit in the board's task rail (?task=690) lands on the full form. Instance 2, nothing saved.
process.env.CDP_PORT ??= '9223';
process.env.CDP_TIMEOUT ??= '30000';
const { open } = await import('./app.mjs');
const app = await open('tasks?view=kanban&task=690');
const { page } = app;
await page.locator('main').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(5000);
const rail = page.locator('main').getByRole('button', { name: /^Edit$/ });
console.log('Edit buttons:', await rail.count());
await rail.first().click();
await page.waitForTimeout(2500);
console.log('after rail Edit ->', page.url());
console.log('full form fields:', JSON.stringify(await page.evaluate(() => ({ project: !!document.querySelector('#project'), tags: !!document.querySelector('input[placeholder="Add a tag..."]'), est: !!document.querySelector('#estimatedTime') }))));
await page.getByRole('button', { name: /^Cancel$/ }).first().click();
await page.waitForTimeout(1500);
console.log('after Cancel ->', page.url());
await app.done();
