// QA-388: the Mongo document list never refreshes (5-minute cache, no Refresh control): a document added or
// deleted elsewhere is invisible / still listed, and Enter in the filter, re-selecting the collection or Prev/Next do nothing.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-388.mjs
// Works in portal_qa_scratch.qa_stale only (a throwaway collection this script seeds, edits and empties through Portal's own rpc).
import { open } from './app.mjs';
import { ensureFixture, rpc, SRC, DB } from './mongo-fixture.mjs';

await ensureFixture();
const COLL = 'qa_stale';
const find = () => rpc('db_mongo_find', { sourceId: SRC, database: DB, collection: COLL, filter: '', limit: 50, skip: 0 });
const wipe = async () => { for (const d of (await find()).docs) await rpc('db_mongo_delete', { sourceId: SRC, database: DB, collection: COLL, id: d.id }); };
await wipe();
await rpc('db_mongo_insert', { sourceId: SRC, database: DB, collection: COLL, doc: JSON.stringify({ _id: 'qa-stale-1', v: 1 }) });

const app = await open('database');
const p = app.page;
const aside = p.locator('aside');
const data = p.getByRole('tabpanel', { name: 'Data' });
await p.reload(); // the sidebar caches the collection list too: start from a fresh one
await p.waitForLoadState('load');
await p.waitForTimeout(1500);
await aside.getByRole('button', { name: 'portal_qa_scratch', exact: true }).first().click();
await aside.getByRole('button', { name: COLL, exact: true }).first().click();
await p.waitForTimeout(1500);
const view = async () => (await data.innerText()).replace(/\n+/g, ' | ').match(/\d+ documents?|"qa-stale-\d"/g)?.join(', ');
console.log('opened:', await view());

// 1. a document is added elsewhere
await rpc('db_mongo_insert', { sourceId: SRC, database: DB, collection: COLL, doc: JSON.stringify({ _id: 'qa-stale-2', v: 1 }) });
console.log('added elsewhere; the collection really holds', (await find()).total);
const filter = data.getByPlaceholder(/Filter, e\.g\./);
await filter.press('Enter'); // same filter again
await p.waitForTimeout(1200);
console.log('after Enter in the filter:', await view());
await aside.getByRole('button', { name: 'qa_docs', exact: true }).first().click();
await p.waitForTimeout(800);
await aside.getByRole('button', { name: COLL, exact: true }).first().click();
await p.waitForTimeout(1200);
console.log('after leaving and re-opening the collection:', await view());
console.log(await app.shot('QA-388-before-added-elsewhere-not-listed'));
const refreshControl = await data.getByRole('button', { name: /refresh|reload/i }).count();
console.log('Refresh/Reload buttons in the pane:', refreshControl);
const stale = /\b1 documents?\b/.test((await view()) ?? '') && (await find()).total === 2;
console.log(stale ? 'BUG: the list still says 1 document, the collection holds 2' : 'ok: list follows the collection');

// 2. a document is deleted elsewhere: still listed; Save says why it cannot work
await rpc('db_mongo_delete', { sourceId: SRC, database: DB, collection: COLL, id: '"qa-stale-1"' });
await p.reload();
await p.waitForLoadState('load');
await p.waitForTimeout(1500);
await aside.getByRole('button', { name: 'portal_qa_scratch', exact: true }).first().click();
await aside.getByRole('button', { name: COLL, exact: true }).first().click();
await p.waitForTimeout(1500);
console.log('fresh load after deleting qa-stale-1 elsewhere:', await view());

await wipe();
await app.done();
