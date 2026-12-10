// QA-242 verify: what the Query tab does for a MongoDB collection, and how a failure reads there.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-242-verify-querytab.mjs
import { open } from './app.mjs';
import { ensureFixture } from './mongo-fixture.mjs';

await ensureFixture();
const app = await open('database');
const p = app.page;
const aside = p.locator('aside');
await aside.getByRole('button', { name: 'portal_qa_scratch', exact: true }).first().click();
await aside.getByRole('button', { name: 'qa_docs', exact: true }).first().click();
await p.waitForTimeout(1200);
await p.getByRole('tab', { name: 'Query' }).click();
await p.waitForTimeout(800);
const panel = p.getByRole('tabpanel', { name: 'Query' });
console.log('[Query tab]', (await panel.innerText()).replace(/\n+/g, ' | ').slice(0, 400));
console.log(await app.shot('QA-242-after-mongo-query-tab'));
await app.done();
