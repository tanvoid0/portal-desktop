// QA-254: deleting the only document on the last page leaves an empty page ("No documents.") with the
// count still saying N documents; the page is not clamped.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-254.mjs
// Works in portal_qa_scratch.qa_many only. Tops the collection up so the last page holds exactly one document.
import { open } from './app.mjs';
import { ensureFixture, rpc, SRC, DB } from './mongo-fixture.mjs';

await ensureFixture();
const total = (await rpc('db_mongo_find', { sourceId: SRC, database: DB, collection: 'qa_many', filter: '', limit: 1, skip: 0 })).total;
for (let n = total; n % 50 !== 1; n++) await rpc('db_mongo_insert', { sourceId: SRC, database: DB, collection: 'qa_many', doc: JSON.stringify({ n, label: `row ${n}` }) });

const app = await open('database');
const p = app.page;
const aside = p.locator('aside');
const data = p.getByRole('tabpanel', { name: 'Data' });
await aside.getByRole('button', { name: 'portal_qa_scratch', exact: true }).first().click();
await aside.getByRole('button', { name: 'qa_many', exact: true }).first().click();
await p.waitForTimeout(1200);
while (!(await data.getByRole('button', { name: 'Next', exact: true }).isDisabled())) {
  await data.getByRole('button', { name: 'Next', exact: true }).click();
  await p.waitForTimeout(700);
}
console.log('last page:', (await data.innerText()).replace(/\n+/g, ' | ').slice(0, 120));
await data.locator('button.font-mono').first().click();
await data.getByRole('button', { name: 'Delete', exact: true }).click();
await p.getByRole('alertdialog').getByRole('button', { name: 'Confirm' }).click();
await p.waitForTimeout(1500);
const t = (await data.innerText()).replace(/\n+/g, ' | ');
console.log('after delete:', t.slice(0, 140));
console.log(await app.shot('QA-254-before-empty-last-page-after-delete'));
console.log(/No documents\./.test(t) && /Page [2-9]/.test(t) ? 'BUG: stranded on an empty page' : 'ok');
await app.done();
