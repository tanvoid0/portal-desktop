// QA-267: a Redis vault credential whose secret is a redis:// URL and whose metadata says ssl:true connects in PLAINTEXT.
// The container on 6379 has no TLS, so a TLS connection cannot succeed: a source that asks for TLS must FAIL.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-267-redis-url-secret-ignores-ssl-flag.mjs
import { openDb, shotOf } from './redis-ui.mjs';
import { pass, rpc, rpcTry } from './dbx-verify.mjs';
import { create } from './dbx-creds.mjs';

const H = { host: '127.0.0.1', port: 6379, engine: 'redis' };
await create([
  ['QA redis url ssl flag', { ...H, ssl: true }, 'redis://127.0.0.1:6379'],  // URL secret + ssl:true  (the bug)
  ['QA redis ssl flag', { ...H, ssl: true }, 'unused-pw'],                    // host/port + ssl:true   (control: honoured)
  ['QA redis rediss url', H, 'rediss://127.0.0.1:6379'],                      // rediss:// secret       (control: honoured)
]);
const list = async (label) => { const s = (await rpc('db_list_sources')).find((x) => x.label.startsWith(label)); const t0 = Date.now(); const r = await rpcTry('db_redis_list_databases', { sourceId: s.id }); return { ...r, ms: Date.now() - t0 }; };
const res = [];
for (const [label, shouldFail] of [['QA redis ssl flag', true], ['QA redis rediss url', true], ['QA redis url ssl flag', true]]) {
  const r = await list(label);
  const failed = !r.ok;
  console.log(`${label}: ${failed ? 'FAILED as a TLS source must: ' + JSON.stringify(r.body).slice(0, 90) : 'CONNECTED and listed ' + r.body.length + ' databases (db0 = ' + r.body[0]?.keys + ' keys) in plaintext'} (${r.ms} ms)`);
  res.push(pass(failed === shouldFail, `${label}: ssl/TLS requested -> must not connect to a non-TLS server`));
}
const app = await openDb({ width: 1280, height: 900 });
await app.page.waitForTimeout(12000);
const node = app.page.locator('aside > div').filter({ hasText: /QA redis url ssl flag \(redis\)/ }).first();
await node.scrollIntoViewIfNeeded();
console.log('shot', await shotOf(node, 'QA-267-before-url-secret-with-ssl-true-lists-databases-in-plaintext'));
console.log(res.every(Boolean) ? 'ALL PASS' : 'FAIL: URL-secret + ssl:true connects in plaintext');
await app.done();
