// Tasks verify 7a: list the card buttons' accessible names on the Kanban board (read-only).
process.env.CDP_PORT ??= '9223';
process.env.CDP_TIMEOUT ??= '30000';
const { open } = await import('./app.mjs');
const app = await open('tasks?view=kanban');
const { page } = app;
await page.locator('main').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(5000);
const names = await page.locator('main button').evaluateAll((bs) => bs.filter((b) => b.offsetParent).map((b) => `${b.getAttribute('aria-label')} | title=${b.getAttribute('title')} | text=${(b.innerText || '').trim().slice(0, 30)}`));
console.log(names.filter((n) => /QA verify|Move|Create subtask|status/i.test(n)).slice(0, 12).join('\n'));
console.log('total visible buttons', names.length);
await app.done();
