// QA-249: the edit switch is per DATABASE on Mongo (owner decision 2026-12-04).
// admin / config / local and their system.* collections stay read-only until their own switch is on.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-249.mjs
// Writes only to the scratch database portal_qa_scratch (positive control). Admin and local are
// probed read-only: they open a collection and count the write buttons. Every in-memory switch the
// script turns on is turned back off in `finally`.
import { open } from './app.mjs';
import { rpc, SRC, DB } from './mongo-fixture.mjs';

const SCOPES = ['admin', 'admin/system.*', 'local', 'local/system.*', DB];
const setScope = (scope, editable) => rpc('db_set_editable', { sourceId: SRC, editable, scope });

async function probe(db, coll, shotName) {
  const app = await open('database');
  const p = app.page;
  const aside = p.locator('aside');
  const data = p.getByRole('tabpanel', { name: 'Data' });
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
  const shot = await app.shot(shotName);
  await app.done();
  return { controls, shot };
}

// Seed one document into the scratch db only if its collection is empty (needs the scratch switch on).
async function ensureScratchDoc() {
  const p = await rpc('db_mongo_find', { sourceId: SRC, database: DB, collection: 'qa_docs', filter: '', limit: 1, skip: 0 });
  if (p.total > 0) return;
  await setScope(DB, true);
  await rpc('db_mongo_insert', { sourceId: SRC, database: DB, collection: 'qa_docs', doc: JSON.stringify({ kind: 'qa-249 seed' }) });
}

const results = [];
try {
  for (const s of SCOPES) await setScope(s, false);
  await ensureScratchDoc();
  await setScope(DB, false);

  // 1. Everything off: a system collection in admin is read-only.
  results.push(['all off: admin.system.version', await probe('admin', 'system.version', 'QA-249-after-all-off-admin-system')]);

  // 2. Database on, system.* still off: the system collection stays read-only.
  await setScope('admin', true);
  results.push(['admin on, admin/system.* off: admin.system.version', await probe('admin', 'system.version', 'QA-249-after-admin-on-system-off')]);

  // 3. Database and system.* both on: the write controls render.
  await setScope('admin/system.*', true);
  results.push(['admin + admin/system.* on: admin.system.version', await probe('admin', 'system.version', 'QA-249-after-admin-and-system-on')]);
  await setScope('admin', false);
  await setScope('admin/system.*', false);

  // 4. local stays read-only with its own switch off.
  results.push(['local off: local.startup_log', await probe('local', 'startup_log', 'QA-249-after-local-off')]);

  // 5. Positive control on the scratch database: switch on, plain collection, controls render.
  await setScope(DB, true);
  results.push([`${DB} on: ${DB}.qa_docs`, await probe(DB, 'qa_docs', 'QA-249-after-scratch-db-on')]);
} finally {
  for (const s of SCOPES) await setScope(s, false);
}

for (const [label, { controls, shot }] of results) {
  console.log(`${label}: write controls rendered ->`, JSON.stringify(controls));
  console.log(`  screenshot: ${shot}`);
}
