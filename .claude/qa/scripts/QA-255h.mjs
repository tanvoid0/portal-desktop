// QA-255 (h) + QA-256 (d): what a restricted ACL user sees.
//   user qanotx  (+@all -@transaction): edit / delete need WATCH/MULTI/EXEC -> what does the owner see?
//   user qanosel (+@all -select): selecting db != 0 is refused
//   user qakeys  (~qa:allowed:* only): opening a key outside the pattern (pipeline error shape)
//   CDP_PORT=9223 node .claude/qa/scripts/QA-255h.mjs
import { openDb, shotOf } from './redis-ui.mjs';
import { pass, cli, rpc, rpcTry } from './dbx-verify.mjs';
import { create } from './dbx-creds.mjs';

const results = [];
const ok = (c, w, d) => results.push(pass(c, w, d));
cli('acl', 'setuser', 'qanotx', 'on', '>qapass', '~*', '&*', '+@all', '-@transaction');
cli('acl', 'setuser', 'qanosel', 'on', '>qapass', '~*', '&*', '+@all', '-select');
cli('acl', 'setuser', 'qakeys', 'on', '>qapass', '~qa:allowed:*', '&*', '+@all');
const H = { host: '127.0.0.1', port: 6379, engine: 'redis' };
await create([['QA redis acl nosel', { ...H, username: 'qanosel' }, 'qapass'], ['QA redis acl keys', { ...H, username: 'qakeys' }, 'qapass']]);
cli('-n', '6', 'set', 'qa:r255h:key', 'original');
cli('-n', '6', 'set', 'qa:allowed:k', 'ok');
const app = await openDb({ width: 1280, height: 900 });
const { page } = app;
await page.waitForTimeout(6000);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const node = (label) => page.locator('aside > div').filter({ hasText: new RegExp(esc(label) + ' \\((Docker|redis)\\)') }).first();
const dlg = page.locator('[role=alertdialog]');
const toasts = async () => (await page.locator('[role=alert]').allInnerTexts()).map((t) => t.replace(/\n+/g, ' / ')).join(' // ');
const paneText = async () => (await page.locator('section').innerText()).replace(/\n+/g, ' | ');
async function open(label, n) {
  const b = node(label).getByRole('button', { name: new RegExp(`^db${n}\\b`) });
  await b.scrollIntoViewIfNeeded(); await b.click(); await page.waitForTimeout(1500);
}

console.log('== (h) user without @transaction');
const sw = node('QA redis acl notx').getByRole('switch');
await sw.scrollIntoViewIfNeeded();
if ((await sw.getAttribute('aria-checked')) !== 'true') await sw.click();
await page.waitForTimeout(400);
await open('QA redis acl notx', 6);
const pat = page.getByPlaceholder(/^Pattern/); await pat.fill('qa:r255h:*'); await pat.press('Enter'); await page.waitForTimeout(900);
await page.locator('section button.font-mono', { hasText: 'qa:r255h:key' }).first().click(); await page.waitForTimeout(900);
await page.locator('section textarea').first().fill('edited by notx');
await page.getByRole('button', { name: 'Save', exact: true }).click(); await page.waitForTimeout(500);
await dlg.getByRole('button', { name: 'Confirm' }).click(); await page.waitForTimeout(1500);
const t1 = await toasts();
console.log('   toast after Save:', t1);
console.log('   panel:', (await paneText()).slice(0, 260));
console.log('   shot', await shotOf(page, 'QA-255-after-acl-user-without-transaction-edit-refused'));
ok(cli('-n', '6', 'get', 'qa:r255h:key') === 'original', 'value untouched (the edit was refused, not half-applied)');
ok(/not allowed to run this command|NOPERM|no permissions/i.test(t1) && !/Pipeline failures/.test(t1), 'visible, readable error naming the denied command', t1.slice(0, 220));
await page.getByRole('button', { name: 'Delete', exact: true }).click(); await page.waitForTimeout(400);
await dlg.getByRole('button', { name: 'Confirm' }).click(); await page.waitForTimeout(1500);
ok(cli('-n', '6', 'exists', 'qa:r255h:key') === '1', 'Delete refused too, key still there', await toasts());
// create (NX) still works for this user
// the two persistent error toasts sit over the New key button (QA-243): click it through the DOM
await page.getByRole('button', { name: 'New key' }).evaluate((b) => b.click());
await page.getByPlaceholder('Key').fill('qa:r255h:created'); await page.getByPlaceholder('Value').fill('nx ok');
await page.getByRole('button', { name: 'Create', exact: true }).click(); await page.waitForTimeout(400);
await dlg.getByRole('button', { name: 'Confirm' }).click(); await page.waitForTimeout(1500);
ok(cli('-n', '6', 'get', 'qa:r255h:created') === 'nx ok', 'Create (SET NX) still works for the user without @transaction');

console.log('== (d) user without SELECT');
let t = (await node('QA redis acl nosel').innerText()).replace(/\n+/g, ' | ');
console.log('   sidebar:', t.slice(0, 100));
await open('QA redis acl nosel', 1);
let p = await paneText();
ok(/Database 1 is not available on this server/.test(p) && /may not run SELECT/.test(p), 'db1 with -select: "Database 1 is not available ... may not run SELECT"', p.slice(0, 300));
await open('QA redis acl nosel', 0);
ok((await page.locator('section button.font-mono').count()) > 100, 'db0 (no SELECT needed) still lists keys');

console.log('== key-restricted user: open a key outside ~qa:allowed:*');
await open('QA redis acl keys', 0);
const pat2 = page.getByPlaceholder(/^Pattern/); await pat2.fill('qa:string:plain'); await pat2.press('Enter'); await page.waitForTimeout(900);
const row = page.locator('section button.font-mono', { hasText: 'qa:string:plain' }).first();
if (await row.count()) {
  await row.click(); await page.waitForTimeout(1200);
  p = await paneText();
  console.log('   pane:', p.slice(0, 300));
  ok(!/Pipeline failures/.test(p), 'opening a forbidden key does not show a raw "Pipeline failures: [...]" dump', p.slice(0, 260));
  console.log('   shot', await shotOf(page, 'QA-256-before-acl-key-pattern-raw-pipeline-failures'));
} else console.log('   SCAN returned no row for that user - skipped; pane:', (await paneText()).slice(0, 160));

cli('-n', '6', 'del', 'qa:r255h:key', 'qa:r255h:created', 'qa:allowed:k');
console.log('\n' + (results.every(Boolean) ? 'ALL PASS' : `FAILURES: ${results.filter((x) => !x).length} of ${results.length}`));
await app.done();
