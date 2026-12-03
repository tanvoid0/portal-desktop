// QA-256 (verify round): the Redis source tree reports INFO/CONFIG/auth/network failures instead of looking healthy.
// PASS/FAIL per check. Also greps the app log for DbExplorer lines and for every password used here.
//
//   CDP_PORT=9223 node .claude/qa/scripts/QA-256.mjs [phase1|phase2|phase3]   (default: all)
// Needs: dev instance 2 (CDP 9223, rpc 18422), `portal-qa-redis` on 6379 (no requirepass at start; phase2 sets then
// resets it), vault credentials from dbx-creds.mjs (created here). phase3 needs `portal-qa-redis-small` on 6380
// (`docker run -d --name portal-qa-redis-small -p 127.0.0.1:6380:6379 redis:7-alpine redis-server --databases 2`).
import { openDb, shotOf } from './redis-ui.mjs';
import { pass, cli, cliAuth, rpc, rpcTry, qaRedisSource, logLines, logSize } from './dbx-verify.mjs';
import { create as createCreds, SET as CRED_SET } from './dbx-creds.mjs';
import { execFileSync } from 'node:child_process';

const phase = process.argv[2] ?? 'all';
const run = (n) => phase === 'all' || phase === n;
const PASSWORDS = ['qapass', 'secretpw', 'not-the-password', 'unused-pw'];
const results = [];
const ok = (c, w, d) => results.push(pass(c, w, d));
const startLog = logSize();

await createCreds();
const app = await openDb({ width: 1280, height: 900 });
const { page } = app;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const node = (label) => page.locator('aside > div').filter({ hasText: new RegExp(esc(label) + ' \\((Docker|redis)\\)') }).first();
const sidebarText = async (label) => (await node(label).innerText()).replace(/\n+/g, ' | ');
const dbRow = (label, n) => node(label).getByRole('button', { name: new RegExp(`^db${n}\\b`) });
const fresh = async () => { await page.reload(); await page.waitForSelector('aside'); await page.waitForTimeout(6000); };
const paneText = async () => (await page.locator('section').innerText().catch(() => '')).replace(/\n+/g, ' | ');
const select = async (label, n) => { const b = dbRow(label, n); await b.scrollIntoViewIfNeeded(); await b.click(); await page.waitForTimeout(1500); };
const sourceId = async (labelPart) => (await rpc('db_list_sources')).find((s) => s.label.includes(labelPart))?.id;

if (run('phase1')) {
  console.log('\n== phase 1: server without a password');
  await fresh();
  // (g) healthy counts
  let t = await sidebarText('portal-qa-redis');
  ok(/db0 \| 1514 \| db1 \| 1 \|/.test(t), 'healthy source: db0 1514, db1 1', t.slice(0, 120));
  // counts follow a write: create a key in db2 through the UI, then delete it
  await page.getByRole('switch').first().scrollIntoViewIfNeeded();
  const sw = node('portal-qa-redis').getByRole('switch');
  if ((await sw.getAttribute('aria-checked')) !== 'true') await sw.click();
  await select('portal-qa-redis', 2);
  await page.getByRole('button', { name: 'New key' }).click();
  await page.getByPlaceholder('Key').fill('qa:r256:count'); await page.getByPlaceholder('Value').fill('x');
  await page.getByRole('button', { name: 'Create', exact: true }).click(); await page.waitForTimeout(400);
  await page.locator('[role=alertdialog]').getByRole('button', { name: 'Confirm' }).click(); await page.waitForTimeout(2000);
  t = await sidebarText('portal-qa-redis');
  ok(/db2 \| 1 \|/.test(t), 'after creating a key in db2 the sidebar count follows (db2 = 1)', t.slice(0, 140));
  await page.locator('section button.font-mono', { hasText: 'qa:r256:count' }).first().click(); await page.waitForTimeout(700);
  await page.getByRole('button', { name: 'Delete', exact: true }).click(); await page.waitForTimeout(400);
  await page.locator('[role=alertdialog]').getByRole('button', { name: 'Confirm' }).click(); await page.waitForTimeout(2000);
  t = await sidebarText('portal-qa-redis');
  ok(/db2 \| 0 \|/.test(t), 'after deleting it, db2 = 0 again', t.slice(0, 140));

  // (c) ACL user without @dangerous
  t = await sidebarText('QA redis acl user');
  ok(/db0 \| — \| db1 \| — \|.*db15 \| — \|/.test(t) && !/db0 \| 0/.test(t), 'ACL user: db0..db15 listed with "—" (not 0)', t.slice(0, 80));
  ok(/Key counts unavailable: this user may not run INFO/.test(t), 'ACL user: the unavailable-counts note is shown', t.slice(-170));
  await node('QA redis acl user').scrollIntoViewIfNeeded();
  console.log('   shot', await shotOf(node('QA redis acl user'), 'QA-256-after-acl-user-unknown-counts-and-note'));
  await select('QA redis acl user', 0);
  const rows0 = await page.locator('section button.font-mono').count();
  ok(rows0 > 100, 'ACL user: db0 (shown as —) lists its keys', `${rows0} key rows`);
  await select('QA redis acl user', 1);
  let p = await paneText();
  ok(/qa:db1:key/.test(p), 'ACL user: db1 is reachable and shows qa:db1:key', p.slice(0, 120));
  await select('QA redis acl user', 3);
  p = await paneText();
  ok(/No keys/.test(p), 'ACL user: an empty db shows "No keys"', p.slice(0, 140));
  console.log('   shot', await shotOf(page, 'QA-256-after-acl-user-empty-db-no-keys'));

  // (b) wrong / blank password against a server that has none
  t = await sidebarText('QA redis wrong password');
  ok(/Redis rejected the saved username\/password/.test(t) && !/NOAUTH|WRONGPASS/.test(t), 'vault wrong password: "rejected the saved username/password"', t.slice(-130));
  t = await sidebarText('QA redis blank password');
  ok(/db0 \| 1514/.test(t), 'vault blank password vs a server with no password: connects (nothing to reject)', t.slice(0, 80));

  // (e) unreachable
  t = await sidebarText('QA redis unreachable');
  ok(/cannot connect to Redis/.test(t), 'unreachable port: visible error in the sidebar', t.slice(-60));
  console.log('   shot', await shotOf(page.locator('aside'), 'QA-256-after-sidebar-wrong-password-unreachable-sources'));
}

if (run('phase2')) {
  console.log('\n== phase 2: requirepass set on the QA container');
  console.log('   config set requirepass ->', cli('config', 'set', 'requirepass', 'secretpw'));
  try {
    const dockerSrc = await qaRedisSource();
    await fresh();
    // (a) discovered Docker source, default credentials
    let t = await sidebarText('portal-qa-redis');
    ok(/default credentials didn't work/.test(t) && /vault credential/.test(t), 'Docker source: default-credentials hint visible', t.slice(0, 260));
    ok(!/NOAUTH/.test(t) && !/db0 \| 0/.test(t), 'Docker source: no raw NOAUTH, no healthy-looking db0 0');
    console.log('   shot', await shotOf(page.locator('aside'), 'QA-256-after-requirepass-docker-source-hint'));
    const sc = await rpcTry('db_redis_scan', { sourceId: dockerSrc, dbIndex: 0, pattern: '*', cursor: '0' });
    ok(!sc.ok && /default credentials didn't work/.test(JSON.stringify(sc.body)) && !/NOAUTH/.test(JSON.stringify(sc.body)), 'scan over rpc: same hint, no NOAUTH', JSON.stringify(sc.body).slice(0, 200));
    const gt = await rpcTry('db_redis_get', { sourceId: dockerSrc, dbIndex: 0, key: 'qa:string:plain' });
    ok(!gt.ok && !/NOAUTH/.test(JSON.stringify(gt.body)), 'get over rpc: no raw NOAUTH', JSON.stringify(gt.body).slice(0, 160));
    // (b) vault credentials
    t = await sidebarText('QA redis wrong password');
    ok(/Redis rejected the saved username\/password/.test(t), 'vault WRONG password vs requirepass: "rejected the saved username/password"', t.slice(-130));
    t = await sidebarText('QA redis blank password');
    ok(/has no password, but the Redis server requires one/.test(t), 'vault BLANK password vs requirepass: "has no password, but the Redis server requires one"', t.slice(-170));
    t = await sidebarText('QA redis url ssl flag');
    ok(/has no password, but the Redis server requires one/.test(t), 'URL secret without a password vs requirepass: same "no password" wording', t.slice(-170));
    t = await sidebarText('QA redis good password');
    ok(/db0 \| 1514 \| db1 \| 1/.test(t), 'vault CORRECT password: works, counts shown', t.slice(0, 100));
    t = await sidebarText('QA redis acl user');
    ok(/db0 \| — /.test(t), 'ACL user (own password) still works with requirepass on default', t.slice(0, 80));
    await select('QA redis good password', 0);
    const rows = await page.locator('section button.font-mono').count();
    ok(rows > 100, 'correct-password source: scanning db0 lists keys', `${rows} rows`);
    console.log('   shot', await shotOf(page.locator('aside'), 'QA-256-after-requirepass-vault-credential-wordings'));
    // refused write on the auth-failing source is also worded
    await rpc('db_set_editable', { sourceId: dockerSrc, editable: true });
    const wr = await rpcTry('db_redis_write', { sourceId: dockerSrc, dbIndex: 0, write: { op: 'set', key: 'qa:r256:x', value: 'x', ttl: null, create: true, keepTtl: false, version: null } });
    ok(!wr.ok && /default credentials didn't work/.test(JSON.stringify(wr.body)) && !/NOAUTH/.test(JSON.stringify(wr.body)), 'write over rpc: same hint, no NOAUTH', JSON.stringify(wr.body).slice(0, 140));
    await rpc('db_set_editable', { sourceId: dockerSrc, editable: false });
    // db index that needs auth at SELECT time: db != 0 on the default-credentials source
    const sc5 = await rpcTry('db_redis_scan', { sourceId: dockerSrc, dbIndex: 5, pattern: '*', cursor: '0' });
    ok(!sc5.ok && /default credentials didn't work/.test(JSON.stringify(sc5.body)), 'db5 scan on the default-credentials source: auth wording, not "database not available"', JSON.stringify(sc5.body).slice(0, 200));
  } finally {
    console.log('   requirepass reset ->', cliAuth('secretpw', 'config', 'set', 'requirepass', ''));
  }
}

if (run('phase3')) {
  console.log('\n== phase 3: server with only 2 databases (portal-qa-redis-small on 6380)');
  const small = execFileSync('docker', ['ps', '--filter', 'name=portal-qa-redis-small', '--format', '{{.Names}}'], { encoding: 'utf8' }).trim();
  if (small !== 'portal-qa-redis-small') console.log('   container portal-qa-redis-small is not running - skipping');
  else {
    // ACL user without INFO/CONFIG on the small server, and a vault credential for it
    execFileSync('docker', ['exec', small, 'redis-cli', 'acl', 'setuser', 'qadanger', 'on', '>qapass', '~*', '&*', '+@all', '-@dangerous']);
    await createCreds([['QA redis small acl', { host: '127.0.0.1', port: 6380, engine: 'redis', username: 'qadanger' }, 'qapass']]);
    await page.reload(); await page.waitForSelector('aside'); await page.waitForTimeout(6000);
    let t = await sidebarText('QA redis small acl');
    ok(/db15/.test(t), 'small server via restricted ACL user: db0..db15 offered (the user cannot ask how many exist)', t.slice(0, 100));
    await select('QA redis small acl', 5);
    const p = await paneText();
    ok(/Database 5 is not available on this server/.test(p), 'selecting db5 on a 2-database server: "Database 5 is not available on this server..."', p.slice(0, 260));
    console.log('   shot', await shotOf(page, 'QA-256-after-db5-not-available-on-2-db-server'));
    await select('QA redis small acl', 1);
    ok(/No keys/.test(await paneText()), 'db1 (exists, empty) shows "No keys"', (await paneText()).slice(0, 100));
  }
}

// (f) app log
console.log('\n== app log (portal.jsonl, lines written during this run)');
const lines = logLines(null, startLog);
const dbx = lines.filter((l) => /"context":"DbExplorer"/.test(l));
console.log(`   ${dbx.length} DbExplorer line(s) this run`);
const msgs = dbx.map((l) => { try { return JSON.parse(l).message; } catch { return l; } });
const degraded = msgs.filter((m) => /refused, (key counts|database count)/.test(m));
const perSource = {};
for (const m of degraded) perSource[m] = (perSource[m] ?? 0) + 1;
ok(Object.values(perSource).every((n) => n === 1), 'each degraded-listing note logged once per source', JSON.stringify(Object.values(perSource)));
for (const m of [...new Set(msgs)].slice(0, 14)) console.log('   log:', m.slice(0, 230));
const leaks = PASSWORDS.filter((pw) => lines.some((l) => l.includes(pw)));
ok(leaks.length === 0, 'no password used in this run appears anywhere in the log', leaks.length ? `LEAKED: ${leaks}` : `checked ${PASSWORDS.join(', ')} over ${lines.length} lines`);
ok(msgs.some((m) => /QA redis unreachable/.test(m)), 'unreachable failure is logged with the source label');

console.log('\n' + (results.every(Boolean) ? 'ALL PASS' : `FAILURES: ${results.filter((x) => !x).length} of ${results.length}`));
await app.done();
