import { open } from './app.mjs';
import { tasksByTitle } from './qa-tasks-lib.mjs';
const [t] = await tasksByTitle('QA Task Doc');
const app = await open(`tasks/${t.id}/edit`);
await app.page.waitForTimeout(1800);
console.log('note visible:', await app.page.getByText(/replaces the document link/).count());
console.log('shot', await app.shot('QA-224-after-doc-linked-task-note-before-pick'));
await app.done();
