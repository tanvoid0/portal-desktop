// QA-242 verify: write failures (duplicate _id) and a null _id document read as plain sentences.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-242-verify-writes.mjs
// Works in portal_qa_scratch.qa_docs (duplicate insert is rejected, nothing changes) and
// portal_qa_scratch.qa_nullid (a throwaway collection this script seeds with one null-_id document).
import { open } from './app.mjs';
import { ensureFixture, rpc, SRC, DB } from './mongo-fixture.mjs';

await ensureFixture();
const nullTotal = (await rpc('db_mongo_find', { sourceId: SRC, database: DB, collection: 'qa_nullid', filter: '', limit: 1, skip: 0 })).total;
if (nullTotal === 0) await rpc('db_mongo_insert', { sourceId: SRC, database: DB, collection: 'qa_nullid', doc: JSON.stringify({ _id: null, kind: 'QA null id' }) });

const app = await open('database');
const p = app.page;
const aside = p.locator('aside');
const data = p.getByRole('tabpanel', { name: 'Data' });
const RAW = /Kind: |RawDocumentBuf|WriteError|labels: |source: |server response|Debug/;
const bad = [];
const say = (ok, msg) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) bad.push(msg);
};

// 1. duplicate _id insert
await aside.getByRole('button', { name: 'portal_qa_scratch', exact: true }).first().click();
await aside.getByRole('button', { name: 'qa_docs', exact: true }).first().click();
await p.waitForTimeout(1200);
await data.getByRole('button', { name: 'New document' }).click();
await data.locator('textarea').fill('{"_id": "str-id", "kind": "QA duplicate insert"}');
await data.getByRole('button', { name: 'Insert', exact: true }).click();
await p.getByRole('alertdialog').getByRole('button', { name: 'Confirm' }).click();
await p.waitForTimeout(1500);
const toasts = (await p.locator('body').innerText())
  .split('\n')
  .filter((l) => /Insert document failed|_id already exists|Kind: |WriteError/.test(l))
  .join(' | ');
console.log('   toast(s):', toasts);
say(toasts.length > 0, 'a toast reports the failed insert');
say(!RAW.test(toasts), 'toast has no driver Debug text');
say(!/^Error: /.test(toasts) && !/\bError: /.test(toasts), 'toast has no stray "Error: " prefix');
console.log(await app.shot('QA-242-after-duplicate-id-toast'));

// 2. null _id document
await aside.getByRole('button', { name: 'qa_nullid', exact: true }).first().click();
await p.waitForTimeout(600);
// the failed insert left its text in the editor: leaving the collection must ask (QA-253)
say((await p.getByRole('alertdialog').count()) === 1, 'leaving the collection with the failed insert still in the editor asks first');
await p.getByRole('alertdialog').getByRole('button', { name: 'Discard' }).click();
await p.waitForTimeout(1200);
const rows = data.locator('button.font-mono');
console.log('   rows in qa_nullid:', await rows.count(), '|', (await rows.allInnerTexts()).join(','));
await rows.first().click();
await p.waitForTimeout(500);
const save = data.getByRole('button', { name: 'Save', exact: true });
const del = data.getByRole('button', { name: 'Delete', exact: true });
say(await save.isDisabled(), 'Save is disabled for a null _id document');
say(await del.isDisabled(), 'Delete is disabled for a null _id document');
const txt = (await data.innerText()).replace(/\n+/g, ' | ');
console.log('   pane text:', txt.slice(0, 320));
say(/null|_id/i.test(txt.split('Delete')[1] ?? ''), 'a hint explains why they are disabled');
console.log(await app.shot('QA-242-after-null-id-save-delete-disabled'));

console.log(bad.length ? `RESULT: ${bad.length} FAIL: ${bad.join(' | ')}` : 'RESULT: all ok');
await app.done();
