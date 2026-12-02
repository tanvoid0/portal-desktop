// QA-257: Redis connect failures all read "cannot connect to Redis (Io)" / "(AuthenticationFailed)" (a Rust ErrorKind
// Debug name), take 8-15 s for TLS mismatches, and the app log line does not say which source failed.
//
//   CDP_PORT=9223 node .claude/qa/scripts/QA-257.mjs
// Creates vault credentials "QA redis ssl flag", "QA redis Mixed rediss", "QA redis unreachable",
// "QA redis wrong password" (remove with redis-creds.mjs --drop). The QA container must be running without TLS.
import { readFileSync } from 'node:fs';
import { openDb, shotOf, sourceNode } from './redis-ui.mjs';
import { rpc, rpcTry, SRC } from './redis-fixture.mjs';
import { ensureCreds, CREDS } from './redis-creds.mjs';

const want = ['QA redis ssl flag', 'QA redis Mixed rediss', 'QA redis unreachable', 'QA redis wrong password'];
await ensureCreds(CREDS.filter(([n]) => want.includes(n)));
const sources = await rpc('db_list_sources');
console.log('1. RPC db_redis_list_databases per source (what the sidebar shows as its error text):');
for (const n of want) {
  const s = sources.find((x) => x.label.startsWith(n));
  const t0 = Date.now();
  const r = await rpcTry('db_redis_list_databases', { sourceId: s.id });
  console.log(`   ${n.padEnd(26)} ${((Date.now() - t0) / 1000).toFixed(1)}s  ${JSON.stringify(r.body)}`);
}
const bad = await rpcTry('db_redis_scan', { sourceId: SRC, dbIndex: 99, pattern: '', cursor: '0' });
console.log('2. scan of logical db 99 (does not exist):', JSON.stringify(bad.body));
const ttl = await fetch(`http://127.0.0.1:${process.env.PORTAL_RPC_PORT ?? 18421 + Number(process.env.CDP_PORT ?? 9222) - 9222}/rpc/db_redis_write`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: `{"sourceId":"${SRC}","dbIndex":6,"write":{"op":"set","key":"qa:r257","value":"x","ttl":100000000000000000000,"create":true}}`,
});
console.log('3. TTL box value 99999999999999999999 (UI sends it as a JS number):', (await ttl.text()).slice(0, 160));

// log: which source failed?
const dir = `${process.env.APPDATA}/com.tanvoid0.portal-desktop.dev.instance-${Number(process.env.CDP_PORT ?? 9222) - 9221}/instance-${Number(process.env.CDP_PORT ?? 9222) - 9221}/logs/portal.jsonl`;
try {
  const lines = readFileSync(dir, 'utf8').split('\n').filter((l) => /db_redis_list_databases failed/.test(l)).slice(-4);
  console.log('4. last app-log lines for the failures above (no source, host or port in them):\n   ' + lines.map((l) => JSON.parse(l).message).join('\n   '));
} catch (e) { console.log('4. could not read', dir, String(e).slice(0, 80)); }

// UI: how long does the sidebar say "Loading..." for the TLS-mismatched source?
const app = await openDb({ width: 1280, height: 800 });
const t0 = Date.now();
const node = sourceNode(app.page, 'QA redis ssl flag');
let txt = '';
while (Date.now() - t0 < 40000) {
  txt = (await node.innerText()).replace(/\n+/g, ' | ');
  if (!/Loading\.\.\./.test(txt)) break;
  await app.page.waitForTimeout(500);
}
console.log(`5. UI: "QA redis ssl flag" showed Loading... for ${((Date.now() - t0) / 1000).toFixed(1)}s, then: ${txt.replace(/^.*Enable editing \| /, '')}`);
await node.scrollIntoViewIfNeeded();
console.log('   shot', await shotOf(app.page, 'QA-257-before-tls-mismatch-reads-cannot-connect-io'));
await app.done();
