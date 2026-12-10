// Tasks verify 6 (QA-297): the saved project of "QA verify A" (#691) survives the edits made while the project list was still loading.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-tasks-verify-6-project-kept.mjs
process.env.CDP_PORT ??= '9223';
process.env.CDP_TIMEOUT ??= '30000';
const { open } = await import('./app.mjs');
const ID = process.env.QA_TASK_ID ?? '691';
const app = await open(`tasks/${ID}`);
const { page } = app;
await page.locator('main h1, main h2').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(3000);
console.log('detail Project row:', JSON.stringify((await page.locator('main').innerText()).match(/Project\n([^\n]*)/)?.[1]));
await page.goto(new URL(`/tasks/${ID}/edit`, page.url()).href);
await page.locator('#title').waitFor({ timeout: 60000 });
for (let i = 0; i < 14; i++) { const t = (await page.locator('#project').innerText()).trim(); console.log(`edit form t+${i}s project trigger: ${t}`); if (!/Loading/.test(t)) break; await page.waitForTimeout(1000); }
await page.screenshot({ path: new URL('../shots/QA-297-after-edit-form-project-trigger.png', import.meta.url).pathname.replace(/^\//, '') });
await app.done();
