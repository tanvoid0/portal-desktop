// QA-243: never-dismissing error toasts stack over the confirm dialog's Confirm button.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-243.mjs      (window 1280x800)
// Three duplicate-_id inserts (a very common mistake) leave three error toasts; the fourth Insert
// dialog opens underneath them and Confirm is covered.
import { open } from './app.mjs';
import { ensureFixture, rpc, SRC, DB } from './mongo-fixture.mjs';

await ensureFixture();
// make sure `str-id` exists so the UI inserts below really collide (duplicate key)
await rpc('db_mongo_insert', { sourceId: SRC, database: DB, collection: 'qa_docs', doc: '{"_id":"str-id","kind":"string id"}' }).catch(() => {});
const app = await open('database');
const p = app.page;
const aside = p.locator('aside');
const data = p.getByRole('tabpanel', { name: 'Data' });
await aside.getByRole('button', { name: 'portal_qa_scratch', exact: true }).first().click();
await aside.getByRole('button', { name: 'qa_docs', exact: true }).first().click();
await p.waitForTimeout(1200);

async function insertDup(confirm) {
  await data.getByRole('button', { name: 'New document' }).evaluate((el) => el.click()); // toasts may cover it
  await data.locator('textarea').fill('{"_id":"str-id","x":1}');
  await data.getByRole('button', { name: 'Insert', exact: true }).click();
  const dlg = p.getByRole('alertdialog');
  await dlg.waitFor();
  const c = dlg.getByRole('button', { name: 'Confirm' });
  const box = await c.boundingBox();
  const topEl = await p.evaluate(
    ([x, y]) => document.elementFromPoint(x, y)?.closest('[role=alert]') ? 'a toast' : 'the Confirm button',
    [box.x + box.width / 2, box.y + box.height / 2]
  );
  console.log(`Confirm centre is covered by: ${topEl}`);
  if (confirm) await c.evaluate((el) => el.click());
  await p.waitForTimeout(900);
  return topEl;
}

await insertDup(true);
await insertDup(true);
await insertDup(true);
const covered = await insertDup(false);
console.log(await app.shot('QA-243-before-toasts-cover-confirm'));
console.log(covered === 'a toast' ? 'BUG: Confirm is under a toast' : 'ok: Confirm reachable');
await app.done();
