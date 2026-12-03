// QA-247: Query tab with a MongoDB collection selected silently runs SQL against another source.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-247.mjs
import { open } from './app.mjs';
import { ensureFixture } from './mongo-fixture.mjs';

await ensureFixture();
const app = await open('database');
const p = app.page;
const aside = p.locator('aside');
await aside.getByRole('button', { name: 'portal_qa_scratch', exact: true }).first().click();
await aside.getByRole('button', { name: 'qa_docs', exact: true }).first().click();
await p.waitForTimeout(1000);
await p.getByRole('tab', { name: 'Query' }).click();
const q = p.getByRole('tabpanel', { name: 'Query' });
await q.locator('textarea').fill('SELECT name FROM sqlite_master LIMIT 3');
await q.getByRole('button', { name: 'Run' }).click();
await p.waitForTimeout(1200);
const text = (await q.innerText()).replace(/\n+/g, ' | ');
console.log('Query tab text:', text);
console.log('names the source it ran against?', /Portal \(this app\)|against|running on/i.test(text) ? 'yes' : 'NO - nothing says which database ran this (it was Portal\'s own SQLite)');
console.log(await app.shot('QA-247-before-query-tab-runs-on-unnamed-sqlite-source'));
await app.done();
