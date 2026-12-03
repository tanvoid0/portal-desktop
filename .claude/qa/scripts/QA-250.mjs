// QA-250 (polish): Mongo pane copy and labels - "1 documents", raw extended-JSON ids as row
// labels, no db.collection title, "Select a table or view." for a Mongo source.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-250.mjs
import { open } from './app.mjs';
import { ensureFixture, rpc, SRC, DB } from './mongo-fixture.mjs';

await ensureFixture();
for (const _id of [{ $numberLong: '7' }, { $numberInt: '-4' }, { k: { $numberLong: '5' }, n: { $numberInt: '-1' } }, { $date: '2021-05-05T05:05:05Z' }]) {
  await rpc('db_mongo_insert', { sourceId: SRC, database: DB, collection: 'qa_docs', doc: JSON.stringify({ _id, kind: 'typed id' }) }).catch(() => {});
}
const app = await open('database');
const p = app.page;
const aside = p.locator('aside');
const data = p.getByRole('tabpanel', { name: 'Data' });
console.log('before selecting anything:', (await data.innerText()).trim());
await aside.getByRole('button', { name: 'portal_qa_scratch', exact: true }).first().click();
await aside.getByRole('button', { name: 'qa_docs', exact: true }).first().click();
await p.waitForTimeout(1200);
console.log('row labels:', (await data.locator('button.font-mono').allInnerTexts()).join('  ||  '));
console.log('pane mentions the namespace "portal_qa_scratch.qa_docs"?', (await data.innerText()).includes('portal_qa_scratch') ? 'yes' : 'NO');
console.log(await app.shot('QA-250-before-mongo-pane-labels'));
await aside.getByRole('button', { name: 'qa_big', exact: true }).first().click();
await p.waitForTimeout(1200);
console.log('count text:', (await data.innerText()).match(/\d+ documents?/)?.[0]);
await app.done();
