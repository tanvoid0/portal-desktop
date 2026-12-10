// QA-386: "Advanced Settings (optional)" on the task form is a <button> inside a <button>. Nothing is saved; instance 2 (CDP :9223).
//   CDP_PORT=9223 node .claude/qa/scripts/QA-386.mjs
process.env.CDP_PORT ??= '9223';
process.env.CDP_TIMEOUT ??= '30000';
const { open } = await import('./app.mjs');
const app = await open('tasks/create');
const { page } = app;
await page.locator('#title').waitFor({ timeout: 60000 });
console.log('buttons named "Advanced Settings":', await page.getByRole('button', { name: /Advanced Settings/ }).count(), '(expected 1)');
console.log('button elements nested in a button:', await page.evaluate(() => [...document.querySelectorAll('button button')].map((b) => b.parentElement.closest('button').getAttribute('data-slot') + ' > ' + b.getAttribute('data-slot') + ': ' + b.innerText.trim().slice(0, 30))));
await app.done();
