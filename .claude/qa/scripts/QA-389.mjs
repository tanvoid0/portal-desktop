// QA-389: after flipping "Enable editing for database ..." the Mongo pane stays in the old state (switch dimmed, "Editing on"
// badge, Save/Delete live) until the source list refetch finishes; how long?
//   CDP_PORT=9223 node .claude/qa/scripts/QA-389.mjs
// Works in portal_qa_scratch.qa_stale (seeded through Portal's own rpc); the editing switch is restored at the end.
import { open } from './app.mjs';
import { ensureFixture, rpc, SRC, DB } from './mongo-fixture.mjs';

await ensureFixture();
const COLL = 'qa_stale';
const find = () => rpc('db_mongo_find', { sourceId: SRC, database: DB, collection: COLL, filter: '', limit: 50, skip: 0 });
if ((await find()).total === 0) await rpc('db_mongo_insert', { sourceId: SRC, database: DB, collection: COLL, doc: JSON.stringify({ _id: 'qa-stale-1', v: 1 }) });
const t = Date.now();
await rpc('db_list_sources');
console.log('db_list_sources alone takes', Date.now() - t, 'ms');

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
const sw = data.getByRole('switch').first();
const snap = async () => ({
  checked: await sw.getAttribute('aria-checked'),
  disabled: await sw.isDisabled(),
  badge: await data.getByText('Editing on').count(),
  save: await data.getByRole('button', { name: 'Save', exact: true }).count(),
});
console.log('before:', JSON.stringify(await snap()));
const t0 = Date.now();
await sw.click();
await p.waitForTimeout(600);
console.log('in flight:', await app.shot('QA-389-before-switch-off-pane-still-says-editing-on'));
let last = '';
while (Date.now() - t0 < 60000) {
  await p.waitForTimeout(250);
  const s = JSON.stringify(await snap());
  if (s !== last) { console.log(`+${((Date.now() - t0) / 1000).toFixed(1)}s`, s); last = s; }
  if ((await snap()).badge === 0 && !(await snap()).disabled) break;
}
console.log('settled after', ((Date.now() - t0) / 1000).toFixed(1), 's');
console.log('settled:', await app.shot('QA-389-after-switch-off-settled-3s-later'));
await rpc('db_set_editable', { sourceId: SRC, editable: true, scope: DB });
await app.done();
