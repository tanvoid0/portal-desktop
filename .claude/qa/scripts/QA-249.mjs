// QA-249 (needs-decision): the per-SOURCE edit switch exposes write controls for every database
// on the server, including the system databases admin / config / local.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-249.mjs
// READ-ONLY: only opens a collection and looks at which buttons render. Writes nothing.
import { open } from './app.mjs';
import { rpc, SRC } from './mongo-fixture.mjs';

await rpc('db_set_editable', { sourceId: SRC, editable: true }); // in-memory switch, same as the UI toggle
const app = await open('database');
const p = app.page;
const aside = p.locator('aside');
const data = p.getByRole('tabpanel', { name: 'Data' });
for (const [db, coll] of [['admin', 'system.version'], ['local', 'startup_log']]) {
  const dbBtn = aside.getByRole('button', { name: db, exact: true }).first();
  if ((await dbBtn.getAttribute('aria-expanded')) !== 'true') await dbBtn.click();
  await p.waitForTimeout(700);
  await aside.getByRole('button', { name: coll, exact: true }).first().click();
  await p.waitForTimeout(1200);
  await data.locator('button.font-mono').first().click();
  const controls = {
    'New document': await data.getByRole('button', { name: 'New document' }).count(),
    Save: await data.getByRole('button', { name: 'Save', exact: true }).count(),
    Delete: await data.getByRole('button', { name: 'Delete', exact: true }).count(),
  };
  console.log(`${db}.${coll}: write controls rendered ->`, JSON.stringify(controls));
}
console.log(await app.shot('QA-249-before-edit-controls-on-system-database'));
await rpc('db_set_editable', { sourceId: SRC, editable: false });
await app.done();
