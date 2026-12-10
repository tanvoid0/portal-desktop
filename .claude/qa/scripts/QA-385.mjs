// QA-385: New Task "Project" picker says nothing while the project list is still loading (only "No project" is listed; a search says "No projects found.").
// Fresh page load of /tasks/create on instance 2 (CDP :9223); nothing is saved.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-385.mjs
process.env.CDP_PORT ??= '9223';
process.env.CDP_TIMEOUT ??= '30000';
const { open } = await import('./app.mjs');
const app = await open('tasks/create');
const { page } = app;
const shot = (n) => page.screenshot({ path: new URL(`../shots/${n}.png`, import.meta.url).pathname.replace(/^\//, '') });
await page.locator('#title').waitFor({ timeout: 60000 });
await page.reload(); await page.waitForLoadState('load');
await page.locator('#project').waitFor({ timeout: 60000 });
await page.locator('#project').click();
const t0 = Date.now();
console.log('trigger text:', JSON.stringify((await page.locator('#project').innerText()).trim()));
console.log('options right after opening:', await page.getByRole('option').count(), '| text containing "oading":', await page.getByText(/oading/).count());
await shot('QA-385-before-project-picker-says-nothing-while-loading');
await page.keyboard.type('portal');
await page.waitForTimeout(300);
console.log('typed "portal" while loading -> options:', await page.getByRole('option').count(), '| "No projects found." visible:', await page.getByText('No projects found.').count());
await shot('QA-385-before-project-picker-no-projects-found-while-loading');
for (let i = 0; i < 40 && (await page.getByRole('option').count()) === 0; i++) await page.waitForTimeout(500);
console.log(`options appeared ${((Date.now() - t0) / 1000).toFixed(1)} s after opening`, '| options:', await page.getByRole('option').count());
await app.done();
