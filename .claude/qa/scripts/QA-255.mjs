// QA-255 (verify round): Redis Save / Delete are compare-and-set; the TTL box no longer re-arms a stale TTL.
// PASS/FAIL per check, MONITOR sequence printed for every write.
//
//   CDP_PORT=9223 node .claude/qa/scripts/QA-255.mjs
// Needs: dev instance 2 on CDP 9223 (rpc 18422), QA container `portal-qa-redis` (this script uses db0 qa:string:plain/ttl
// read-only-ish and db6 keys qa:r255:* which it creates and removes), no requirepass.
import { openDb, selectDb, setEditing } from './redis-ui.mjs';
import { pass, cli, pipe, rpc, rpcTry, qaRedisSource, startMonitor } from './dbx-verify.mjs';

const c6 = (...a) => cli('-n', '6', ...a);
const L = 'portal-qa-redis';
const rsrc = await qaRedisSource();
const mon = startMonitor();
await new Promise((r) => setTimeout(r, 500));
const results = [];
const ok = (c, w, d) => results.push(pass(c, w, d));

// fixtures (db6, ours): clean slate
c6('del', 'qa:r255:stale', 'qa:r255:gone', 'qa:r255:ttl', 'qa:r255:nottl', 'qa:r255:rm', 'qa:r255:typed', 'qa:r255:hash', 'qa:r255:hash2', 'qa:r255:dbl', 'qa:r255:new', 'qa:r255:bin', 'qa:r255:huge', 'qa:r255:list');
pipe(6, [
  ['SET', 'qa:r255:stale', 'original value'], ['SET', 'qa:r255:gone', 'will vanish'],
  ['SET', 'qa:r255:ttl', 'v1', 'EX', 600], ['SET', 'qa:r255:typed', 'v1', 'EX', 600], ['SET', 'qa:r255:rm', 'v1', 'EX', 600],
  ['SET', 'qa:r255:nottl', 'v1'], ['SET', 'qa:r255:dbl', 'v1'],
  ['HSET', 'qa:r255:hash', 'a', '1', 'b', '2'], ['HSET', 'qa:r255:hash2', 'a', '1', 'b', '2'],
  ['SET', 'qa:r255:bin', Buffer.from([0xff, 0xfe, 0x00, 0x80, 0x81])],
  ['SET', 'qa:r255:huge', 'h'.repeat(1200000)],
  ...Array.from({ length: 300 }, (_, i) => ['RPUSH', 'qa:r255:list', `item ${i}`]),
]);

const app = await openDb({ width: 1280, height: 800 });
const { page } = app;
await setEditing(page, L, true);
await selectDb(page, L, 6);
await page.waitForSelector('section button.font-mono');
const dlg = page.locator('[role=alertdialog]');
const ta = () => page.locator('section textarea').first();
const pat = page.getByPlaceholder(/^Pattern/);
await pat.fill('qa:r255:*'); await pat.press('Enter'); await page.waitForTimeout(900);
const row = (k) => page.locator('section button.font-mono', { has: page.locator('span', { hasText: new RegExp(`^${k}$`) }) }).first();
const pick = async (k) => { await row(k).click(); await page.waitForTimeout(800); };
const panel = async () => (await page.locator('section').innerText()).replace(/\n+/g, ' | ');
const alertText = async () => (await page.locator('section [role=alert]').allInnerTexts()).join(' // ').replace(/\n+/g, ' ');
const clickSave = async () => { await page.getByRole('button', { name: 'Save', exact: true }).click(); await page.waitForTimeout(500); };
const confirm = async () => { await dlg.getByRole('button', { name: 'Confirm' }).click(); await page.waitForTimeout(1300); };
const dlgText = async () => (await dlg.innerText()).replace(/\n+/g, ' | ');
const tick = () => mon.mark();
const seq = (m) => mon.since(m).filter((l) => !/"(SCAN|INFO|CLIENT|HELLO|PING|SELECT)"/.test(l)).map((l) => l.replace(/^db\d+ /, '')).join('  ;  ');

// ---------- (a) value changed elsewhere ----------
console.log('\n== (a) stale value');
await pick('qa:r255:stale');
c6('set', 'qa:r255:stale', 'NEWER value written by someone else');
c6('set', 'qa:r255:appeared', 'x'); // a new key: shows up only if the list is refreshed after the refusal
await ta().fill('my edit, made on a stale view');
await clickSave();
ok(/SET qa:r255:stale "my edit, made on a stale view" XX/.test(await dlgText()), 'confirm text is the exact command', await dlgText());
let m = tick();
await confirm();
const aText = await alertText();
ok(c6('get', 'qa:r255:stale') === 'NEWER value written by someone else', 'server still holds the external value', c6('get', 'qa:r255:stale'));
ok(/changed since you opened it/.test(aText), 'inline alert says "changed since you opened it"', aText);
ok(await page.getByRole('button', { name: 'Reload key' }).count() === 1, 'Reload key button offered');
ok((await ta().inputValue()) === 'my edit, made on a stale view', 'draft kept', await ta().inputValue());
ok(await row('qa:r255:appeared').count() === 1, 'key list refreshed after the refusal (new key now listed)');
console.log('   monitor:', seq(m));
console.log('   shot', await app.shot('QA-255-after-stale-save-refused-reload-offered'));
await page.getByRole('button', { name: 'Reload key' }).click(); await page.waitForTimeout(900);
ok((await ta().inputValue()) === 'NEWER value written by someone else', 'Reload key replaces the draft with the current value', await ta().inputValue());
ok(await page.getByRole('button', { name: 'Reload key' }).count() === 0, 'alert cleared after reload');
await ta().fill('edit after reload'); await clickSave();
m = tick(); await confirm();
ok(c6('get', 'qa:r255:stale') === 'edit after reload', 'after Reload, Save works', c6('get', 'qa:r255:stale'));
console.log('   monitor:', seq(m));
c6('del', 'qa:r255:appeared');

// ---------- (b) key deleted while open ----------
console.log('\n== (b) vanished key');
await pick('qa:r255:gone');
c6('del', 'qa:r255:gone');
await ta().fill('draft that must survive');
await clickSave(); m = tick(); await confirm();
const bAlert = await alertText();
ok(/no longer exists/.test(bAlert), 'edit of vanished key: "no longer exists"', bAlert);
ok((await ta().inputValue()) === 'draft that must survive', 'draft kept on vanished key');
ok(await page.getByRole('button', { name: 'Create as new key' }).count() === 1, '"Create as new key" offered');
console.log('   monitor:', seq(m));
console.log('   shot', await app.shot('QA-255-after-vanished-key-draft-kept-create-as-new'));
await page.getByRole('button', { name: 'Create as new key' }).click(); await page.waitForTimeout(500);
ok((await page.getByPlaceholder('Key').inputValue()) === 'qa:r255:gone' && (await page.getByPlaceholder('Value').inputValue()) === 'draft that must survive', 'new-key form prefilled with name + draft', `${await page.getByPlaceholder('Key').inputValue()} / ${await page.getByPlaceholder('Value').inputValue()}`);
await page.getByRole('button', { name: 'Create', exact: true }).click(); await page.waitForTimeout(500);
ok(/SET qa:r255:gone "draft that must survive" NX/.test(await dlgText()), 'Create preview is SET ... NX', await dlgText());
m = tick(); await confirm();
ok(c6('get', 'qa:r255:gone') === 'draft that must survive', 'recreated with the draft', c6('get', 'qa:r255:gone'));
console.log('   monitor:', seq(m));
// delete of a vanished key
await pat.fill('qa:r255:*'); await pat.press('Enter'); await page.waitForTimeout(800);
await pick('qa:r255:gone');
c6('del', 'qa:r255:gone');
await page.getByRole('button', { name: 'Delete', exact: true }).click(); await page.waitForTimeout(500);
m = tick(); await confirm();
ok(/Select a key/.test(await panel()), 'Delete of a vanished key clears the selection', (await panel()).slice(-80));
console.log('   monitor:', seq(m));

// ---------- (c) TTL ----------
console.log('\n== (c) TTL handling');
async function ttlCase(name, box, remove, expectPreview, expectTtl) {
  const key = `qa:r255:${name}`;
  await pick(key);
  const placeholder = await page.getByLabel('TTL in seconds').getAttribute('placeholder');
  await page.waitForTimeout(7000);
  const before = Number(c6('ttl', key));
  if (box) await page.getByLabel('TTL in seconds').fill(box);
  if (remove) await page.getByLabel('Remove expiry').click();
  await ta().fill('v2-' + name);
  await clickSave();
  const text = await dlgText();
  ok(expectPreview.test(text), `${name}: preview matches ${expectPreview}`, text + ` | placeholder="${placeholder}"`);
  m = tick(); await confirm();
  const after = Number(c6('ttl', key));
  ok(expectTtl(before, after), `${name}: TTL before=${before}s after=${after}s`);
  ok(c6('get', key) === 'v2-' + name, `${name}: value saved`);
  console.log('   monitor:', seq(m));
  // the confirm text equals what MONITOR saw executing
  const exec = mon.since(m).find((l) => /"SET"/.test(l)) ?? '';
  const flat = exec.replace(/^db\d+ /, '').replace(/"/g, '').replace(/\s+/g, ' ');
  ok(text.includes('SET') && flat.split(' ').slice(0, 3).join(' ') === `SET ${key} v2-${name}` && flat.endsWith(text.match(/(XX|NX)( KEEPTTL| EX \d+)?/)?.[0] ?? '???'), `${name}: MONITOR command equals the confirm text`, `monitor: ${exec.replace(/^db\d+ /, '')}`);
}
await ttlCase('ttl', '', false, /SET qa:r255:ttl v2-ttl XX KEEPTTL/, (b, a) => a <= b && a >= b - 3);
console.log('   shot', await app.shot('QA-255-after-ttl-untouched-keepttl-preview'));
await ttlCase('typed', '120', false, /SET qa:r255:typed v2-typed XX EX 120/, (b, a) => a > 110 && a <= 120);
await ttlCase('rm', '', true, /SET qa:r255:rm v2-rm XX(?! EX| KEEPTTL)/, (b, a) => a === -1);
await ttlCase('nottl', '', false, /SET qa:r255:nottl v2-nottl XX(?! EX| KEEPTTL)/, (b, a) => a === -1);

// ---------- (d) delete guards + confirm sentences ----------
console.log('\n== (d) delete');
const del = async () => { await page.getByRole('button', { name: 'Delete', exact: true }).click(); await page.waitForTimeout(500); };
await pick('qa:r255:hash');
c6('hset', 'qa:r255:hash', 'a', 'CHANGED');
await del();
ok(/Runs only if the key has not changed since you opened it/.test(await dlgText()), 'small hash delete: honest sentence "Runs only if ..."', await dlgText());
m = tick(); await confirm();
ok(c6('exists', 'qa:r255:hash') === '1', 'changed hash: Delete refused (key still there)');
ok(/changed since you opened it/.test(await alertText()), 'changed hash: conflict alert', await alertText());
console.log('   monitor:', seq(m));
await pick('qa:r255:hash2');
await del();
m = tick(); await confirm();
ok(c6('exists', 'qa:r255:hash2') === '0', 'unchanged hash: Delete works');
console.log('   monitor:', seq(m));
await pick('qa:r255:list');
await del();
ok(/Checks only the part shown \(200 of 300 entries\)/.test(await dlgText()), 'list of 300: sentence "Checks only the part shown (200 of 300 entries)"', await dlgText());
console.log('   shot', await app.shot('QA-255-after-delete-confirm-part-shown-sentence'));
await page.keyboard.press('Escape'); await page.waitForTimeout(300);
await pick('qa:r255:huge');
await del();
ok(/Checks only the first 1 MiB/.test(await dlgText()), 'string >1 MiB: sentence "Checks only the first 1 MiB"', await dlgText());
m = tick(); await confirm();
ok(c6('exists', 'qa:r255:huge') === '0', 'huge string: Delete (allowed) works');
console.log('   monitor:', seq(m));
await pick('qa:r255:bin');
ok(await page.getByRole('button', { name: 'Save', exact: true }).count() === 0, 'binary value: no Save button in the UI', (await panel()).slice(0, 160));

// ---------- (e) double-click Confirm ----------
console.log('\n== (e) double-click Confirm');
await pick('qa:r255:dbl');
await ta().fill('one write only'); await clickSave();
m = tick();
await dlg.getByRole('button', { name: 'Confirm' }).dblclick(); await page.waitForTimeout(1500);
const writes = mon.since(m).filter((l) => /"(SET|DEL)"/.test(l));
ok(writes.length === 1, `exactly one write after a double-click (${writes.length})`, writes.join(' ; '));
const mu = mon.since(m).filter((l) => /"(MULTI|EXEC)"/.test(l)).length;
ok(mu === 2, `one MULTI + one EXEC (${mu})`);

// ---------- (f) backend refuses forged / non-editable writes ----------
console.log('\n== (f) backend refusals (db_redis_write over rpc)');
const w = (body) => rpcTry('db_redis_write', { sourceId: rsrc, dbIndex: 6, write: body });
const set = (key, extra) => ({ op: 'set', key, value: 'forged', ttl: null, create: false, keepTtl: false, version: null, ...extra });
let r = await w(set('qa:r255:stale'));
ok(!r.ok && /no version/i.test(JSON.stringify(r.body)), 'no version token -> refused', JSON.stringify(r.body).slice(0, 140));
r = await w(set('qa:r255:stale', { version: 'deadbeefdeadbeefdeadbeefdeadbeef' }));
ok(!r.ok && /changed since you opened it/.test(JSON.stringify(r.body)) && c6('get', 'qa:r255:stale') === 'edit after reload', 'forged token -> refused', JSON.stringify(r.body).slice(0, 140));
pipe(6, [['SET', 'qa:r255:huge', 'h'.repeat(1200000)]]);
const hv = (await rpc('db_redis_get', { sourceId: rsrc, dbIndex: 6, key: 'qa:r255:huge' }));
r = await w(set('qa:r255:huge', { version: hv.version }));
ok(!r.ok && /larger than 1 MiB/.test(JSON.stringify(r.body)) && c6('strlen', 'qa:r255:huge') === '1200000', 'huge string with its REAL token: edit refused server-side', JSON.stringify(r.body).slice(0, 140));
pipe(6, [['SET', 'qa:r255:bin', Buffer.from([0xff, 0xfe, 0x00, 0x80, 0x81])]]);
const bv = (await rpc('db_redis_get', { sourceId: rsrc, dbIndex: 6, key: 'qa:r255:bin' }));
r = await w(set('qa:r255:bin', { version: bv.version }));
ok(!r.ok && /binary/.test(JSON.stringify(r.body)), 'binary value with its REAL token: edit refused server-side', JSON.stringify(r.body).slice(0, 140));
// a stale-but-well-formed token for the current value is accepted (control: the guard is not simply always-refuse)
const cur = await rpc('db_redis_get', { sourceId: rsrc, dbIndex: 6, key: 'qa:r255:stale' });
r = await w(set('qa:r255:stale', { version: cur.version, value: 'rpc edit ok' }));
ok(r.ok && c6('get', 'qa:r255:stale') === 'rpc edit ok', 'control: correct token over rpc succeeds', JSON.stringify(r.body).slice(0, 100));
// keepTtl + ttl contradiction, TTL 0
r = await w(set('qa:r255:stale', { version: 'x', keepTtl: true, ttl: 5 }));
ok(!r.ok && /KEEPTTL cannot be combined/.test(JSON.stringify(r.body)), 'keepTtl + ttl -> refused', JSON.stringify(r.body).slice(0, 120));
// editing toggled off
await rpc('db_set_editable', { sourceId: rsrc, editable: false });
r = await w(set('qa:r255:stale', { version: cur.version }));
ok(!r.ok && /read-only|editing/i.test(JSON.stringify(r.body)), 'editing off -> write refused', JSON.stringify(r.body).slice(0, 120));
r = await w({ op: 'del', key: 'qa:r255:stale', version: cur.version });
ok(!r.ok && c6('exists', 'qa:r255:stale') === '1', 'editing off -> delete refused');
await rpc('db_set_editable', { sourceId: rsrc, editable: true });

// ---------- (g) New key NX ----------
console.log('\n== (g) new key');
await page.reload(); await page.waitForSelector('aside'); await page.waitForTimeout(2000);
await setEditing(page, L, true); await selectDb(page, L, 6);
await page.getByRole('button', { name: 'New key' }).click();
await page.getByPlaceholder('Key').fill('qa:r255:new'); await page.getByPlaceholder('Value').fill('fresh');
await page.getByRole('button', { name: 'Create', exact: true }).click(); await page.waitForTimeout(500);
ok(/SET qa:r255:new fresh NX/.test(await dlgText()), 'create preview is SET ... NX', await dlgText());
m = tick(); await confirm();
ok(c6('get', 'qa:r255:new') === 'fresh', 'new key created'); console.log('   monitor:', seq(m));
await page.getByRole('button', { name: 'New key' }).click();
await page.getByPlaceholder('Key').fill('qa:r255:new'); await page.getByPlaceholder('Value').fill('overwrite?');
await page.getByRole('button', { name: 'Create', exact: true }).click(); await page.waitForTimeout(500);
m = tick(); await confirm();
ok(c6('get', 'qa:r255:new') === 'fresh', 'NX on an existing key refused, value unchanged');
console.log('   toast:', (await page.locator('[role=alert]').allInnerTexts()).join(' // ').replace(/\n+/g, ' '));

console.log('\n' + (results.every(Boolean) ? 'ALL PASS' : `FAILURES: ${results.filter((x) => !x).length} of ${results.length}`));
c6('del', 'qa:r255:stale', 'qa:r255:gone', 'qa:r255:ttl', 'qa:r255:nottl', 'qa:r255:rm', 'qa:r255:typed', 'qa:r255:hash', 'qa:r255:hash2', 'qa:r255:dbl', 'qa:r255:new', 'qa:r255:bin', 'qa:r255:huge', 'qa:r255:list', 'qa:r255:appeared');
mon.stop();
await app.done();
