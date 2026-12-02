// QA-245: the open document stays in the editor after Prev/Next; nothing in the new page is highlighted.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-245.mjs
import { open } from './app.mjs';
import { ensureFixture } from './mongo-fixture.mjs';

await ensureFixture();
const app = await open('database');
const p = app.page;
const aside = p.locator('aside');
const data = p.getByRole('tabpanel', { name: 'Data' });
await aside.getByRole('button', { name: 'portal_qa_scratch', exact: true }).first().click();
await aside.getByRole('button', { name: 'qa_many', exact: true }).first().click();
await p.waitForTimeout(1200);

await data.locator('button.font-mono').first().click();
const ta = data.locator('textarea');
const before = await ta.inputValue();
await data.getByRole('button', { name: 'Next', exact: true }).click();
await p.waitForTimeout(1200);
const after = await ta.inputValue().catch(() => '');
const ids = await data.locator('button.font-mono').allInnerTexts();
const stale = after === before && !ids.some((i) => before.includes(i));
console.log('page 2 first id:', ids[0], '| editor still shows:', after.match(/"\$oid": "([0-9a-f]+)"/)?.[1]);
console.log(await app.shot('QA-245-before-stale-document-after-next-page'));
console.log(stale ? 'BUG: editor holds a document that is not on the current page' : 'ok: selection cleared on paging');
await app.done();
