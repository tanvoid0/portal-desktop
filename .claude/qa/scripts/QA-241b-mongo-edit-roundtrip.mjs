// Regression for the Mongo editor change (QA-241 / QA-244 touch the same pane + driver): edit, save, persist, new doc, delete.
// portal_qa_scratch only.   CDP_PORT=9223 node .claude/qa/scripts/QA-241b-mongo-edit-roundtrip.mjs
import { open } from './app.mjs';
import { ensureFixture, rpc, SRC, DB } from './mongo-fixture.mjs';
import { pass } from './dbx-verify.mjs';
await ensureFixture();
const find = (coll, f) => rpc('db_mongo_find', { sourceId: SRC, database: DB, collection: coll, filter: f, limit: 5, skip: 0 });
const app = await open('database');
const p = app.page; const aside = p.locator('aside'); const data = p.getByRole('tabpanel', { name: 'Data' });
await p.waitForTimeout(2500);
await aside.getByRole('button', { name: DB, exact: true }).first().click(); await p.waitForTimeout(500);
await aside.getByRole('button', { name: 'qa_docs', exact: true }).first().click(); await p.waitForTimeout(800);
const res = [];
// edit
await data.locator('button.font-mono', { hasText: 'str-id' }).first().click(); await p.waitForTimeout(500);
const ta = data.locator('textarea');
const before = await ta.inputValue();
await ta.fill(before.replace('"string id"', '"edited by QA-241b"'));
await data.getByRole('button', { name: 'Save', exact: true }).click(); await p.waitForTimeout(500);
await p.locator('[role=alertdialog]').getByRole('button', { name: /Confirm|Replace/ }).click(); await p.waitForTimeout(1200);
const after = await find('qa_docs', '{"_id":"str-id"}');
res.push(pass(JSON.stringify(after).includes('edited by QA-241b'), 'edit + Save persisted', JSON.stringify(after).slice(0, 120)));
// restore
await rpc('db_mongo_replace', { sourceId: SRC, database: DB, collection: 'qa_docs', id: '"str-id"', doc: before });
// new doc + delete
await data.getByRole('button', { name: 'New document' }).click(); await p.waitForTimeout(300);
await data.locator('textarea').fill('{"_id":"qa241b-new","v":1}');
await data.getByRole('button', { name: /Insert|Create/ }).click(); await p.waitForTimeout(500);
await p.locator('[role=alertdialog]').getByRole('button', { name: /Confirm|Insert/ }).click().catch(() => {}); await p.waitForTimeout(1200);
res.push(pass((await find('qa_docs', '{"_id":"qa241b-new"}')).total === 1, 'New document inserted'));
await rpc('db_mongo_delete', { sourceId: SRC, database: DB, collection: 'qa_docs', id: '"qa241b-new"' });
res.push(pass((await find('qa_docs', '{"_id":"qa241b-new"}')).total === 0, 'scratch doc removed'));
console.log(res.every(Boolean) ? 'ALL PASS' : 'FAILURES');
await app.done();
