// QA-390: leaving the Database page through the nav (or browser back) with unsaved text in the Mongo editor loses it silently.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-390.mjs
// Works in portal_qa_scratch.qa_stale only (seeded through Portal's own rpc, emptied at the end).
import { open } from './app.mjs';
import { ensureFixture, rpc, SRC, DB } from './mongo-fixture.mjs';

await ensureFixture();
const COLL = 'qa_stale';
const find = () => rpc('db_mongo_find', { sourceId: SRC, database: DB, collection: COLL, filter: '', limit: 50, skip: 0 });
if ((await find()).total === 0) await rpc('db_mongo_insert', { sourceId: SRC, database: DB, collection: COLL, doc: JSON.stringify({ _id: 'qa-stale-1', v: 1 }) });
const app = await open('database');
const p = app.page;
const aside = p.locator('aside');
const data = p.getByRole('tabpanel', { name: 'Data' });
await p.reload();
await p.waitForLoadState('load');
await p.waitForTimeout(1500);
await aside.getByRole('button', { name: 'portal_qa_scratch', exact: true }).first().click();
await aside.getByRole('button', { name: COLL, exact: true }).first().click();
await p.waitForTimeout(1500);
await data.locator('button.font-mono').first().click();
await data.locator('textarea').fill('{"_id": "qa-stale-1", "v": 99, "note": "a long edit I have not saved yet"}');
await p.waitForTimeout(300);
console.log('marker before leaving:', await data.getByText('Unsaved changes').count());
// leave through the app nav
await p.getByRole('link', { name: 'Overview' }).first().click();
await p.waitForTimeout(1200);
console.log('left the page; url:', p.url(), '| dialogs asking:', await p.getByRole('alertdialog').count());
console.log(await app.shot('QA-390-before-left-database-page-with-unsaved-edit'));
await p.goBack();
await p.waitForTimeout(1500);
const back = (await p.locator('main, body').first().innerText()).replace(/\n+/g, ' | ');
console.log('back on:', p.url());
console.log('Data tab text:', (await p.getByRole('tabpanel', { name: 'Data' }).innerText().catch(() => '(no Data tab)')).replace(/\n+/g, ' | ').slice(0, 160));
const kept = back.includes('Unsaved changes') || back.includes('a long edit I have not saved yet');
console.log(kept ? 'ok: edit still there' : 'BUG: unsaved edit lost on leaving the page, no prompt');
console.log(await app.shot('QA-390-before-back-on-database-page-edit-gone'));
await app.done();
