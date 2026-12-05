// QA-249 (Redis): the edit switch is per db. db6 gets Save and New key once its own switch is on; db0 stays read-only.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-249-redis-per-db.mjs   (throwaway redis on 127.0.0.1:6379 only)
import { openDb, selectDb, shotOf } from './redis-ui.mjs';
import { cli } from './dbx-verify.mjs';
cli('-n','6','set','qa:r249:k','v'); cli('set','qa:r249:k0','v');
const app = await openDb({}); const { page } = app;
const sec = () => page.locator('section');
const info = async (l) => console.log(l, 'switch db0:', await page.getByRole('switch',{name:/Enable editing for db0/}).count() ? await page.getByRole('switch',{name:/Enable editing for db0/}).getAttribute('aria-checked') : '-', 'db6:', await page.getByRole('switch',{name:/Enable editing for db6/}).count() ? await page.getByRole('switch',{name:/Enable editing for db6/}).getAttribute('aria-checked'):'-', 'Save', await page.getByRole('button',{name:'Save',exact:true}).count(), 'New key', await page.getByRole('button',{name:/New key|Add key/}).count());
const open = async (db, pat, key) => { await selectDb(page,'portal-qa-redis',db); const p=page.getByPlaceholder(/^Pattern/); await p.fill(pat); await p.press('Enter'); await page.waitForTimeout(900); await page.locator('section button.font-mono',{hasText:key}).first().click(); await page.waitForTimeout(800); };
await open(6,'qa:r249:*','qa:r249:k'); await info('db6 initial');
await page.getByRole('switch',{name:/Enable editing for db6/}).click(); await page.waitForTimeout(600); await info('db6 on');
await shotOf(page,'QA-249-after-redis-db6-on');
await open(0,'qa:r249:*','qa:r249:k0'); await info('db0 (db6 on)');
await shotOf(page,'QA-249-after-redis-db0-still-readonly');
const w = await page.evaluate(async()=>0);
// RPC write to db0 should be refused
import('./redis-fixture.mjs').then(async m=>{ const src=(await m.rpc('db_list_sources')).find(s=>s.label.includes('portal-qa-redis')).id; const r=await m.rpcTry('db_redis_write',{sourceId:src,dbIndex:0,command:'SET',args:['qa:r249:k0','x']}); console.log('rpc write db0 ->', r.ok, JSON.stringify(r.body).slice(0,200)); await page.getByRole('switch',{name:/Enable editing for db6/}).click().catch(()=>{}); await app.done(); });
