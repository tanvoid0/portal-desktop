// QA-255 (c) literally on the seeded db0 keys: qa:string:ttl (has an expiry) and qa:string:plain (none), box untouched.
// Restores both values afterwards (SET ... KEEPTTL / XX through redis-cli, same TTL).
//   CDP_PORT=9223 node .claude/qa/scripts/QA-255c-db0-seeded-keys.mjs
import { openDb, selectDb, setEditing } from './redis-ui.mjs';
import { pass, cli, startMonitor } from './dbx-verify.mjs';

const mon = startMonitor(); await new Promise((r) => setTimeout(r, 400));
const app = await openDb({ width: 1280, height: 800 });
const { page } = app;
await setEditing(page, 'portal-qa-redis', true);
await selectDb(page, 'portal-qa-redis', 0);
const pat = page.getByPlaceholder(/^Pattern/); await pat.fill('qa:string:*'); await pat.press('Enter'); await page.waitForTimeout(900);
const dlg = page.locator('[role=alertdialog]');
const res = [];
for (const [key, orig, hasTtl] of [['qa:string:ttl', cli('get', 'qa:string:ttl'), true], ['qa:string:plain', cli('get', 'qa:string:plain'), false]]) {
  await page.locator('section button.font-mono', { has: page.locator('span', { hasText: new RegExp(`^${key}$`) }) }).first().click(); await page.waitForTimeout(900);
  const ttlBefore = Number(cli('ttl', key));
  await page.waitForTimeout(6000);
  await page.locator('section textarea').first().fill(orig + ' (qa edit)');
  await page.getByRole('button', { name: 'Save', exact: true }).click(); await page.waitForTimeout(500);
  const text = (await dlg.innerText()).replace(/\n+/g, ' | ');
  const m = mon.mark();
  await dlg.getByRole('button', { name: 'Confirm' }).click(); await page.waitForTimeout(1300);
  const ttlAfter = Number(cli('ttl', key));
  const exec = mon.since(m).filter((l) => /"SET"/.test(l)).map((l) => l.replace(/^db\d+ /, '')).join(' ; ');
  console.log(`${key}: confirm: ${text}\n   MONITOR: ${exec}\n   TTL before=${ttlBefore}s (6 s elapsed) after=${ttlAfter}s`);
  res.push(pass(hasTtl ? /XX KEEPTTL/.test(text) && ttlAfter <= ttlBefore && ttlAfter >= ttlBefore - 12 : /SET qa:string:plain .* XX \| Runs/.test(text) && !/KEEPTTL| EX /.test(text) && ttlAfter === -1, `${key}: preview ${hasTtl ? 'XX KEEPTTL, TTL not re-armed' : 'plain XX, still no expiry'}`));
  res.push(pass(exec.includes('XX') && (hasTtl ? exec.includes('KEEPTTL') : !exec.includes('KEEPTTL')), `${key}: MONITOR shows the same command`));
  // restore the value, keep the TTL situation unchanged
  cli('set', key, orig, 'XX', ...(hasTtl ? ['KEEPTTL'] : []));
  console.log(`   restored ${key} = ${JSON.stringify(cli('get', key))}, TTL ${cli('ttl', key)}`);
}
console.log(res.every(Boolean) ? 'ALL PASS' : 'FAILURES');
mon.stop();
await app.done();
