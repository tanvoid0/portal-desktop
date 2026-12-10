// QA-253 verify, neighbourhood: Save clears the unsaved state; editing switched off with a dirty draft; switching database.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-253-verify-more.mjs
// Works in portal_qa_scratch.qa_stale only (seeded and emptied through Portal's own rpc).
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
const ta = data.locator('textarea');
const dialog = p.getByRole('alertdialog');
const bad = [];
const say = (ok, m) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${m}`); if (!ok) bad.push(m); };
await p.reload();
await p.waitForLoadState('load');
await p.waitForTimeout(1500);
await aside.getByRole('button', { name: 'portal_qa_scratch', exact: true }).first().click();
await aside.getByRole('button', { name: COLL, exact: true }).first().click();
await p.waitForTimeout(1500);
const row = data.locator('button.font-mono').first();

// a. Save clears the dirty state
await row.click();
await ta.fill('{"_id": "qa-stale-1", "v": 5}');
await data.getByRole('button', { name: 'Save', exact: true }).click();
await dialog.getByRole('button', { name: 'Confirm' }).click();
await p.waitForTimeout(1500);
say((await data.getByText('Unsaved changes').count()) === 0, 'after Save no "Unsaved changes" marker');
say((await data.getByText('Select a document.').count()) === 1, 'after Save the editor closes ("Select a document.")');
const saved = (await find()).docs[0]?.json ?? '';
say(/"v":\s*5/.test(saved), 'Save persisted v=5 in the database');
await row.click();
await p.waitForTimeout(600);
say((await dialog.count()) === 0, 'reopening the saved document asks nothing');
say(/"v":\s*5/.test(await ta.inputValue()), 'reopened document shows the saved value');

// b. edit switched off while the draft is dirty
await ta.fill('{"_id": "qa-stale-1", "v": 6}');
const sw = data.getByRole('switch').first();
await sw.click();
for (let i = 0; i < 80 && (await data.getByText('Editing on').count()) > 0; i++) await p.waitForTimeout(250); // the switch stays disabled until the source list refetch finishes (QA-389)
await p.waitForTimeout(400);
const afterOff = (await p.locator('body').innerText()).replace(/\n+/g, ' | ');
console.log('   after switching editing off:', (afterOff.match(/Unsaved changes[^|]*/g) ?? ['(no message)']).join(' / '), '| dialogs:', await dialog.count());
console.log(await app.shot('QA-253-after-editing-switched-off-with-dirty-draft-settled'));
say(/Editing is switched off here/.test(afterOff) || (await dialog.count()) > 0, 'a dirty draft is not silently orphaned when editing is switched off');
if ((await dialog.count()) > 0) await dialog.getByRole('button', { name: /Cancel/ }).click();

await rpc('db_set_editable', { sourceId: SRC, editable: true, scope: DB });
await wipe();
console.log(bad.length ? `RESULT: ${bad.length} FAIL: ${bad.join(' | ')}` : 'RESULT: all ok');
await app.done();
