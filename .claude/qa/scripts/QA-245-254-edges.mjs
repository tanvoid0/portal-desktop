// QA-245 / QA-254 verify, edge cases around the fixes.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-245-254-edges.mjs
// Works in portal_qa_scratch.qa_many only (tops it up to 101 documents first, deletes the 101st through
// Portal's own rpc while the pane is open on page 3, i.e. "deleted elsewhere").
import { open } from './app.mjs';
import { ensureFixture, rpc, SRC, DB } from './mongo-fixture.mjs';

await ensureFixture();
const find = (skip, limit = 50, filter = '') => rpc('db_mongo_find', { sourceId: SRC, database: DB, collection: 'qa_many', filter, limit, skip });
let total = (await find(0, 1)).total;
for (; total % 50 !== 1; total++) await rpc('db_mongo_insert', { sourceId: SRC, database: DB, collection: 'qa_many', doc: JSON.stringify({ n: total, label: `row ${total}` }) });
if (total < 101) for (; total < 101; total++) await rpc('db_mongo_insert', { sourceId: SRC, database: DB, collection: 'qa_many', doc: JSON.stringify({ n: total, label: `row ${total}` }) });
console.log('qa_many total before:', total);

const app = await open('database');
const p = app.page;
const aside = p.locator('aside');
const data = p.getByRole('tabpanel', { name: 'Data' });
const rows = data.locator('button.font-mono');
const ta = data.locator('textarea');
const dialog = p.getByRole('alertdialog');
const next = data.getByRole('button', { name: 'Next', exact: true });
const prev = data.getByRole('button', { name: 'Prev', exact: true });
const bad = [];
const say = (ok, msg) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) bad.push(msg);
};
const settle = (ms = 900) => p.waitForTimeout(ms);
const state = async () => (await data.innerText()).replace(/\n+/g, ' | ');

await aside.getByRole('button', { name: 'portal_qa_scratch', exact: true }).first().click();
await aside.getByRole('button', { name: 'qa_many', exact: true }).first().click();
await settle(1500);

// A. 245 through Prev: open a document on page 2, go back to page 1.
await next.click();
await settle();
await rows.nth(3).click();
say((await ta.count()) === 1, 'a document is open on page 2');
await prev.click();
await settle();
say((await ta.count()) === 0 && /Select a document\./.test(await state()), 'Prev closes the open document ("Select a document.")');
say(/Page 1/.test(await state()), 'Prev lands on page 1');
const highlighted = await data.locator('button.font-mono[data-variant="secondary"], button.font-mono.bg-secondary').count();
console.log('   highlighted rows after paging:', highlighted);

// B. 254 "deleted elsewhere": the last page loses its only document while the pane is open on it.
await next.click();
await settle();
await next.click();
await settle();
say(/Page 3/.test(await state()) && (await rows.count()) === 1, 'page 3 holds exactly one document');
const last = (await find(100, 5)).docs[0];
await rpc('db_mongo_delete', { sourceId: SRC, database: DB, collection: 'qa_many', id: last.id });
console.log('   deleted the page-3 document elsewhere:', last.id);
await prev.click();
await settle();
await next.click(); // page 3 again: cached copy still lists the deleted document, a refetch follows
await settle(2500);
const s1 = await state();
console.log('   after Prev, Next:', s1.slice(0, 160));
say(!/Page 3/.test(s1) && /Page 2/.test(s1), 'pane ends on page 2 instead of an empty page 3');
say(!/No documents\./.test(s1), 'no "No documents." panel');
say(/100 documents/.test(s1), 'count reads 100 documents');
say(!/No more documents/.test(s1), 'no "No more documents" note when the total is corrected');
console.log(await app.shot('QA-254-after-last-page-deleted-elsewhere-steps-back'));

// C. dirty editor stays when the page runs dry under it.
await rpc('db_mongo_insert', { sourceId: SRC, database: DB, collection: 'qa_many', doc: JSON.stringify({ n: 100, label: 'row 100' }) });
await p.reload();
await p.waitForLoadState('load');
await settle(1500);
await aside.getByRole('button', { name: 'portal_qa_scratch', exact: true }).first().click();
await aside.getByRole('button', { name: 'qa_many', exact: true }).first().click();
await settle(1500);
await next.click();
await settle();
await next.click();
await settle();
await rows.first().click();
await ta.fill('{"label": "QA edit while its page empties"}');
const gone = (await find(100, 5)).docs[0];
await rpc('db_mongo_delete', { sourceId: SRC, database: DB, collection: 'qa_many', id: gone.id });
await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
await p.evaluate(() => window.dispatchEvent(new Event('focus')));
await settle(2500);
const s2 = await state();
console.log('   after focus refetch with a dirty editor:', s2.slice(0, 200));
const stillEditing = (await ta.count()) === 1 ? await ta.inputValue() : '';
say(/Page 2/.test(s2) || /Page 3/.test(s2), 'pane is on a sane page (' + (s2.match(/Page \d/)?.[0] ?? '?') + ')');
console.log('   editor kept the unsaved text:', stillEditing.includes('QA edit while its page empties'), '| refetch happened:', /Page 2/.test(s2));
console.log(await app.shot('QA-254-after-dirty-editor-while-page-empties'));

console.log(bad.length ? `RESULT: ${bad.length} FAIL: ${bad.join(' | ')}` : 'RESULT: all ok');
await app.done();
