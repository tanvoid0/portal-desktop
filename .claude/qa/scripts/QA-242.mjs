// QA-242: MongoDB errors reach the UI as raw driver Debug dumps (RawDocumentBuf hex, topology blobs).
//   CDP_PORT=9223 node .claude/qa/scripts/QA-242.mjs
// Needs the fixture (mongo-fixture.mjs). Adds two vault sources named "QA mongo ..."; remove with
//   CDP_PORT=9223 node .claude/qa/scripts/mongo-fixture.mjs --drop-creds
import { open } from './app.mjs';
import { ensureFixture, ensureQaCredential } from './mongo-fixture.mjs';

await ensureFixture();
await ensureQaCredential('QA mongo wrong auth', { host: '127.0.0.1', port: 27017, engine: 'mongodb', database: 'admin', username: 'qa_nouser' }, 'wrong-pass');
await ensureQaCredential('QA mongo unreachable', { host: '127.0.0.1', port: 27999, engine: 'mongodb', username: '' }, 'x');

const app = await open('database');
const p = app.page;
const aside = p.locator('aside');
await p.waitForTimeout(18000); // the unreachable source waits ~15s for server selection

const side = (await aside.innerText()).replace(/\n\s*\n/g, '\n');
for (const name of ['QA mongo wrong auth', 'QA mongo unreachable']) {
  const i = side.indexOf(name);
  console.log(`[sidebar: ${name}]`, side.slice(i, i + 330).replace(/\n/g, ' | '));
}
await aside.evaluate((el) => (el.scrollTop = el.scrollHeight));
console.log(await app.shot('QA-242-before-raw-driver-errors-in-sidebar'));

// Query failed panel: an unknown operator
await aside.getByRole('button', { name: 'portal_qa_scratch', exact: true }).first().click();
await aside.getByRole('button', { name: 'qa_docs', exact: true }).first().click();
const data = p.getByRole('tabpanel', { name: 'Data' });
const filter = data.getByPlaceholder(/Filter, e\.g\./);
await filter.fill('{"a":{"$bogus":1}}');
await filter.press('Enter');
await p.waitForTimeout(1500);
const failed = (await data.innerText()).replace(/\n+/g, ' | ');
console.log('[Query failed]', failed.slice(0, 400));
console.log(await app.shot('QA-242-before-query-failed-raw-hex-overflow'));
console.log(/RawDocumentBuf|Kind: /.test(failed) ? 'BUG: raw driver text on screen' : 'ok: readable message');
await app.done();
