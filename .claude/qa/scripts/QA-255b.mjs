// QA-255 extra poking (verify round): TTL changed elsewhere, stream delete sentence, consecutive saves,
// unicode / spaced key names, unchanged big list delete, and a real concurrent writer vs the WATCH/EXEC guard.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-255b.mjs     (QA container db6 keys qa:r255b:*, removed at the end)
import { openDb, selectDb, setEditing } from './redis-ui.mjs';
import { pass, cli, pipe, rpc, rpcTry, qaRedisSource, startMonitor } from './dbx-verify.mjs';
import { spawn } from 'node:child_process';

const c6 = (...a) => cli('-n', '6', ...a);
const L = 'portal-qa-redis';
const rsrc = await qaRedisSource();
const mon = startMonitor();
await new Promise((r) => setTimeout(r, 400));
const results = [];
const ok = (c, w, d) => results.push(pass(c, w, d));
const KEYS = ['qa:r255b:nottl', 'qa:r255b:hadttl', 'qa:r255b:stream', 'qa:r255b:twice', 'qa:r255b:unicode ✓ key', 'qa:r255b:list', 'qa:r255b:race', 'qa:r255b:retype'];
c6('del', ...KEYS);
pipe(6, [
  ['SET', 'qa:r255b:nottl', 'v1'], ['SET', 'qa:r255b:hadttl', 'v1', 'EX', 900],
  ['XADD', 'qa:r255b:stream', '*', 'f', 'v'], ['SET', 'qa:r255b:twice', 'one'],
  ['SET', 'qa:r255b:unicode ✓ key', 'héllo 🌍 世界 — ok'], ['SET', 'qa:r255b:retype', 'was a string'],
  ...Array.from({ length: 300 }, (_, i) => ['RPUSH', 'qa:r255b:list', `item ${i}`]),
  ['SET', 'qa:r255b:race', 'same'],
]);

const app = await openDb({ width: 1280, height: 800 });
const { page } = app;
await setEditing(page, L, true);
await selectDb(page, L, 6);
await page.waitForSelector('section button.font-mono');
const dlg = page.locator('[role=alertdialog]');
const ta = () => page.locator('section textarea').first();
const pat = page.getByPlaceholder(/^Pattern/);
await pat.fill('qa:r255b:*'); await pat.press('Enter'); await page.waitForTimeout(900);
const row = (k) => page.locator('section button.font-mono', { has: page.locator('span', { hasText: new RegExp(`^${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).first();
const pick = async (k) => { await row(k).click(); await page.waitForTimeout(800); };
const alertText = async () => (await page.locator('section [role=alert]').allInnerTexts()).join(' // ').replace(/\n+/g, ' ');
const dlgText = async () => (await dlg.innerText()).replace(/\n+/g, ' | ');
const clickSave = async () => { await page.getByRole('button', { name: 'Save', exact: true }).click(); await page.waitForTimeout(500); };
const confirm = async () => { await dlg.getByRole('button', { name: 'Confirm' }).click(); await page.waitForTimeout(1300); };

console.log('== TTL added elsewhere to a key that had none; editor untouched box');
await pick('qa:r255b:nottl');
c6('expire', 'qa:r255b:nottl', '300'); // someone gives the key an expiry after the editor loaded
await ta().fill('v2'); await clickSave();
const t1 = await dlgText();
await confirm();
const ttlAfter = Number(c6('ttl', 'qa:r255b:nottl'));
ok(ttlAfter > 0, 'external EXPIRE survives a save made with the box showing "Keep current (no expiry)"', `preview: ${t1.split('|')[1]?.trim()}; TTL after save = ${ttlAfter}s (300s was set elsewhere)`);

console.log('== TTL removed elsewhere (PERSIST) from a key that had one');
await pick('qa:r255b:hadttl');
c6('persist', 'qa:r255b:hadttl');
await ta().fill('v2'); await clickSave(); await confirm();
ok(c6('ttl', 'qa:r255b:hadttl') === '-1' && c6('get', 'qa:r255b:hadttl') === 'v2', 'PERSIST elsewhere + KEEPTTL: key stays without expiry, value saved', `TTL ${c6('ttl', 'qa:r255b:hadttl')}`);

console.log('== two consecutive saves without reloading');
await pick('qa:r255b:twice');
await ta().fill('two'); await clickSave(); await confirm();
await page.waitForTimeout(500);
await ta().fill('three'); await clickSave(); await confirm();
ok(c6('get', 'qa:r255b:twice') === 'three' && (await alertText()) === '', 'second save in a row works (version refreshed after the first)', `server=${c6('get', 'qa:r255b:twice')} alert="${await alertText()}"`);

console.log('== key retyped elsewhere (string -> hash) while open');
await pick('qa:r255b:retype');
c6('del', 'qa:r255b:retype'); c6('hset', 'qa:r255b:retype', 'f', 'v');
await ta().fill('edit on retyped'); await clickSave(); await confirm();
ok(c6('type', 'qa:r255b:retype') === 'hash' && /changed since you opened it/.test(await alertText()), 'string->hash under the editor: refused as changed, hash intact', await alertText());

console.log('== unicode / emoji value, key name with spaces + non-ASCII');
await pick('qa:r255b:unicode ✓ key');
const orig = await ta().inputValue();
await ta().fill(orig + ' +edit'); await clickSave();
ok(/qa:r255b:unicode/.test(await dlgText()), 'preview quotes the odd key name', await dlgText());
await confirm();
ok(c6('get', 'qa:r255b:unicode ✓ key') === 'héllo 🌍 世界 — ok +edit', 'unicode value round-trips through guarded save', c6('get', 'qa:r255b:unicode ✓ key'));
await page.getByRole('button', { name: 'Delete', exact: true }).click(); await page.waitForTimeout(400); await confirm();
ok(c6('exists', 'qa:r255b:unicode ✓ key') === '0', 'delete of the odd-named key works');

console.log('== stream key (viewer unsupported): delete sentence');
await pick('qa:r255b:stream');
await page.getByRole('button', { name: 'Delete', exact: true }).click(); await page.waitForTimeout(500);
ok(/Checks only the key type/.test(await dlgText()), 'stream delete says it checks only the key type', await dlgText());
await dlg.getByRole('button', { name: 'Cancel' }).click(); await page.waitForTimeout(300);

console.log('== 300-entry list: unchanged delete works; change inside the shown 200 is caught; change at row 250 is not (documented)');
await pick('qa:r255b:list');
c6('lset', 'qa:r255b:list', '10', 'CHANGED inside window');
await page.getByRole('button', { name: 'Delete', exact: true }).click(); await page.waitForTimeout(400); await confirm();
ok(c6('exists', 'qa:r255b:list') === '1' && /changed since you opened it/.test(await alertText()), 'change at row 10 (shown): delete refused');
await page.getByRole('button', { name: 'Reload key' }).click(); await page.waitForTimeout(900);
c6('lset', 'qa:r255b:list', '250', 'CHANGED beyond window');
await page.getByRole('button', { name: 'Delete', exact: true }).click(); await page.waitForTimeout(400);
const sentence = await dlgText();
await confirm();
ok(c6('exists', 'qa:r255b:list') === '0', 'change at row 250 (not covered) is NOT detected - delete proceeds', `sentence said: ${sentence.split('|')[2]?.trim()}`);

console.log('== real concurrent writer: same-value SET loop vs guarded writes over rpc');
const tok = (await rpc('db_redis_get', { sourceId: rsrc, dbIndex: 6, key: 'qa:r255b:race' })).version;
const writer = spawn('docker', ['exec', 'portal-qa-redis', 'redis-cli', '-n', '6', '-r', '400000', '-i', '0', 'SET', 'qa:r255b:race', 'same'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));
const m = mon.mark();
let okN = 0, changedN = 0, other = [];
for (let i = 0; i < 40; i++) {
  const r = await rpcTry('db_redis_write', { sourceId: rsrc, dbIndex: 6, write: { op: 'set', key: 'qa:r255b:race', value: 'same', ttl: null, create: false, keepTtl: false, version: tok } });
  if (r.ok) okN++; else if (/changed since you opened it/.test(JSON.stringify(r.body))) changedN++; else other.push(JSON.stringify(r.body).slice(0, 100));
}
writer.kill();
cli('-n', '6', 'ping');
const execs = mon.since(m).filter((l) => /"EXEC"/.test(l)).length, multis = mon.since(m).filter((l) => /"MULTI"/.test(l)).length;
console.log(`   40 guarded writes with the token still valid (value always "same"): ok=${okN} refused-as-changed=${changedN} other=${other.length} ${other[0] ?? ''}; MULTI seen ${multis}, EXEC seen ${execs} (monitor only keeps non-local clients)`);
ok(other.length === 0 && okN + changedN === 40, 'every attempt either applied or was refused with the changed message (no other outcome)');
console.log(`   ${changedN > 0 ? 'EXEC-nil path observed live (refused while token compare passed, writer touched the key)' : 'NOTE: no EXEC-nil observed in this run (writer never landed inside the WATCH..EXEC window)'}`);

console.log('\n' + (results.every(Boolean) ? 'ALL PASS' : `FAILURES: ${results.filter((x) => !x).length} of ${results.length}`));
c6('del', ...KEYS);
mon.stop();
await app.done();
