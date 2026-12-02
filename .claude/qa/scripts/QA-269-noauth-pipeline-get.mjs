// Repro: opening a key after the server started requiring a password shows the raw redis-rs
// "Pipeline failures: [(Index 0, error: "NOAUTH": Authentication required.), ...]" dump instead of the
// QA-256 default-credentials hint (scan / list / write are worded; get and the compare read of a guarded write are not).
//   CDP_PORT=9223 node .claude/qa/scripts/QA-269-noauth-pipeline-get.mjs
import { openDb, selectDb, shotOf } from './redis-ui.mjs';
import { pass, cli, cliAuth, rpcTry, qaRedisSource } from './dbx-verify.mjs';

const src = await qaRedisSource();
const app = await openDb({ width: 1280, height: 800 });
const { page } = app;
await selectDb(page, 'portal-qa-redis', 0);
const pat = page.getByPlaceholder(/^Pattern/); await pat.fill('qa:string:*'); await pat.press('Enter'); await page.waitForTimeout(900);
await page.locator('section button.font-mono', { hasText: 'qa:string:plain' }).first().click(); await page.waitForTimeout(800);
console.log('opened qa:string:plain; now: config set requirepass ->', cli('config', 'set', 'requirepass', 'secretpw'));
let ok = true;
try {
  await page.locator('section button.font-mono', { hasText: 'qa:string:json' }).first().click(); await page.waitForTimeout(1500);
  const p = (await page.locator('section').innerText()).replace(/\n+/g, ' | ');
  console.log('pane:', p.slice(0, 330));
  ok = !/NOAUTH|Pipeline failures/.test(p);
  console.log('shot', await shotOf(page, 'QA-269-before-open-key-after-requirepass-raw-pipeline-noauth'));
  const r = await rpcTry('db_redis_get', { sourceId: src, dbIndex: 0, key: 'qa:string:plain' });
  console.log('rpc db_redis_get:', JSON.stringify(r.body).slice(0, 200));
} finally {
  console.log('requirepass reset ->', cliAuth('secretpw', 'config', 'set', 'requirepass', ''));
}
console.log(pass(ok, 'opening a key after auth became required shows the QA-256 hint, no raw NOAUTH / Pipeline dump'));
await app.done();
