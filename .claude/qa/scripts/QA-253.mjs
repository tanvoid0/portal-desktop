// QA-253: clicking another document (or applying a filter) throws away the text typed in the editor
// with no warning.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-253.mjs
import { open } from './app.mjs';
import { ensureFixture } from './mongo-fixture.mjs';

await ensureFixture();
const app = await open('database');
const p = app.page;
const aside = p.locator('aside');
const data = p.getByRole('tabpanel', { name: 'Data' });
await aside.getByRole('button', { name: 'portal_qa_scratch', exact: true }).first().click();
await aside.getByRole('button', { name: 'qa_many', exact: true }).first().click();
await p.waitForTimeout(1200);

const rows = data.locator('button.font-mono');
const ta = data.locator('textarea');
await rows.nth(0).click();
await ta.fill('{"label": "a long edit I have not saved yet"}');
await rows.nth(1).click(); // an accidental click on the next row
const now = await ta.inputValue();
console.log('dialogs asking about unsaved changes:', await p.getByRole('alertdialog').count());
console.log('editor now holds:', now.replace(/\s+/g, ' ').slice(0, 80));
console.log(await app.shot('QA-253-before-unsaved-edit-silently-replaced'));
console.log(now.includes('long edit') ? 'ok: edit kept' : 'BUG: unsaved edit discarded without a prompt');
await app.done();
