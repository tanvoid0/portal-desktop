// QA-224: on a document-linked task, choosing a project replaces the document link; what does the form say, and is the result what it says?
import { open } from './app.mjs';
import { tasksByTitle, link, rpc } from './qa-tasks-lib.mjs';
const [t] = await tasksByTitle('QA Task Doc');
const app = await open(`tasks/${t.id}/edit`);
const { page } = app;
await page.waitForTimeout(1500);
await page.getByRole('combobox').first().click();
await page.waitForTimeout(500);
await page.getByRole('option', { name: /^QA Run A/ }).first().click();
await page.waitForTimeout(500);
const txt = await page.locator('main').innerText();
console.log('note near Project/Linked Document:', JSON.stringify((txt.match(/Project[\s\S]{0,260}/)?.[0] ?? '').replace(/\s+/g, ' ')));
console.log('shot', await app.shot('QA-224-after-doc-linked-task-pick-project-note'));
console.log('(not saved) backend link still:', link((await tasksByTitle('QA Task Doc'))[0]));
await page.getByRole('button', { name: 'Cancel' }).click();
await page.waitForTimeout(800);
console.log('after Cancel backend link:', link((await tasksByTitle('QA Task Doc'))[0]));
await app.done();
