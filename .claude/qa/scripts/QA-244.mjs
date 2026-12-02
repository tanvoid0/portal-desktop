// QA-244 (verify round): a MongoDB vault credential marked ssl:true must use TLS (and so FAIL against the plaintext
// local mongod, with the plain TLS message) - never connect in plaintext.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-244.mjs
// The mongod on 27017 has no TLS, so a real TLS success path cannot be tested here. Writes happen only in portal_qa_scratch.
// Clean up: node .claude/qa/scripts/mongo-fixture.mjs --drop-creds
import { open } from './app.mjs';
import { ensureQaCredential, ensureFixture } from './mongo-fixture.mjs';
import { pass, logLines, logSize, rpc, rpcTry } from './dbx-verify.mjs';

const results = [];
const ok = (c, w, d) => results.push(pass(c, w, d));
const startLog = logSize();
const H = { host: '127.0.0.1', port: 27017, engine: 'mongodb' };
const PW = ['mongopw456', 'uripw789', 'uripw000'];
await ensureQaCredential('QA mongo tls flag', { ...H, ssl: true, username: 'qamongo' }, PW[0]);
await ensureQaCredential('QA mongo uri tls', H, `mongodb://qamongo:${PW[1]}@127.0.0.1:27017/?tls=true&directConnection=true`);
await ensureQaCredential('QA mongo uri tlsfalse', { ...H, ssl: true }, `mongodb://qamongo:${PW[2]}@127.0.0.1:27017/?tls=false&directConnection=true`);
await ensureQaCredential('QA mongo uri plainflag', { ...H, ssl: true }, 'mongodb://127.0.0.1:27017/?directConnection=true');
await ensureQaCredential('QA mongo plain', H, 'unused');
const src = async (l) => (await rpc('db_list_sources')).find((s) => s.label.startsWith(l));
const listDbs = async (l) => { const s = await src(l); const t0 = Date.now(); const r = await rpcTry('db_mongo_list_databases', { sourceId: s.id }); return { ...r, ms: Date.now() - t0, id: s.id }; };
const TLS = /Could not connect to 127\.0\.0\.1:27017 over TLS/;

for (const [label, what] of [
  ['QA mongo tls flag', 'vault ssl:true (host/port) vs plaintext mongod'],
  ['QA mongo uri tls', 'mongodb://...?tls=true URI'],
  ['QA mongo uri tlsfalse', 'ssl:true + URI tls=false (fail-closed: treated as TLS)'],
  ['QA mongo uri plainflag', 'ssl:true + URI with no tls option (flag upgrades it)'],
]) {
  const r = await listDbs(label);
  ok(!r.ok && TLS.test(JSON.stringify(r.body)), `${what}: list fails with the TLS message`, `${r.ms} ms; ${JSON.stringify(r.body).slice(0, 230)}`);
  ok(!r.ok && !/Kind:|Topology|ServerSelection|Server selection timeout/.test(JSON.stringify(r.body)), `${what}: no raw driver dump in the message`);
}
let r = await listDbs('QA mongo plain');
ok(r.ok && Array.isArray(r.body) && r.body.includes('admin'), 'plain credential (no ssl) still connects and lists databases', `${r.ms} ms; ${Array.isArray(r.body) ? r.body.length + ' databases' : JSON.stringify(r.body).slice(0, 120)}`);

// the TLS message must not appear for a non-connect failure: a plain source, duplicate _id insert + replace of a missing doc (scratch db only)
await ensureFixture();
const plain = await src('QA mongo plain');
await rpc('db_set_editable', { sourceId: plain.id, editable: true });
const ins = await rpcTry('db_mongo_insert', { sourceId: plain.id, database: 'portal_qa_scratch', collection: 'qa_docs', doc: JSON.stringify({ _id: 'str-id', again: true }) });
ok(!ins.ok && /E11000|duplicate/i.test(JSON.stringify(ins.body)) && !/TLS|SSL/i.test(JSON.stringify(ins.body)), 'plain source, duplicate _id insert: driver error, no TLS wording', JSON.stringify(ins.body).slice(0, 160));
const rep = await rpcTry('db_mongo_replace', { sourceId: plain.id, database: 'portal_qa_scratch', collection: 'qa_docs', id: JSON.stringify('no-such-id'), doc: '{"x":1}' });
ok(!rep.ok && !/TLS|SSL/i.test(JSON.stringify(rep.body)), 'plain source, replace of a missing document: no TLS wording', JSON.stringify(rep.body).slice(0, 160));
await rpc('db_set_editable', { sourceId: plain.id, editable: false });

// writes on a TLS source that cannot connect: nothing was sent, so "failed during the write / may have been applied" would be false
const tls = await src('QA mongo tls flag');
await rpc('db_set_editable', { sourceId: tls.id, editable: true });
const w = await rpcTry('db_mongo_insert', { sourceId: tls.id, database: 'portal_qa_scratch', collection: 'qa_docs', doc: JSON.stringify({ _id: 'tls-write-probe' }) });
ok(!w.ok && TLS.test(JSON.stringify(w.body)) && !/may or may not/.test(JSON.stringify(w.body)), 'TLS source, insert that cannot connect: TLS message, NOT "may or may not have been applied"', JSON.stringify(w.body).slice(0, 230));
const chk = await rpc('db_mongo_find', { sourceId: 'sdk:mongodb', database: 'portal_qa_scratch', collection: 'qa_docs', filter: '{"_id":"tls-write-probe"}', limit: 1, skip: 0 });
ok(chk.total === 0, 'the probe document did not reach the server');
await rpc('db_set_editable', { sourceId: tls.id, editable: false });

// UI: what the sidebar shows
const app = await open('database');
const node = app.page.locator('aside > div').filter({ hasText: /QA mongo tls flag \(mongodb\)/ }).first();
const tStart = Date.now();
let t = '';
while (Date.now() - tStart < 90000) { t = (await node.innerText()).replace(/\n+/g, ' | '); if (!/Loading/.test(t)) break; await app.page.waitForTimeout(1000); }
console.log(`   sidebar left "Loading..." after ${Math.round((Date.now() - tStart) / 1000)} s`);
ok(TLS.test(t), 'sidebar shows the TLS message under the ssl:true source', t.slice(0, 260));
await node.scrollIntoViewIfNeeded();
console.log('   shot', await app.shot('QA-244-after-ssl-flag-source-fails-with-tls-message'));

// log
const lines = logLines(null, startLog);
const mongo = lines.filter((l) => /MongoDB/.test(l) && /DbExplorer/.test(l));
console.log(`   ${mongo.length} MongoDB DbExplorer log line(s):`); for (const l of new Set(mongo.map((x) => { try { return JSON.parse(x).message; } catch { return x; } }))) console.log('   log:', String(l).slice(0, 300));
const leaks = PW.filter((pw) => lines.some((l) => l.includes(pw)));
ok(leaks.length === 0, 'no password / URI secret in the app log', leaks.length ? `LEAKED ${leaks}` : `checked ${PW.join(', ')} and "mongodb://qamongo" over ${lines.length} lines`);
ok(!lines.some((l) => /mongodb:\/\/qamongo/.test(l)), 'no connection string with credentials in the log');

console.log(results.every(Boolean) ? 'ALL PASS' : `FAILURES: ${results.filter((x) => !x).length} of ${results.length}`);
await app.done();
