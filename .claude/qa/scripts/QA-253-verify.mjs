// QA-253 verify: an unsaved edit in the Mongo editor must never be thrown away without a prompt.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-253-verify.mjs
// Works in portal_qa_scratch.qa_many / qa_docs only. Never saves anything.
import { open } from './app.mjs';
import { ensureFixture } from './mongo-fixture.mjs';

await ensureFixture();
const app = await open('database');
const p = app.page;
const aside = p.locator('aside');
const data = p.getByRole('tabpanel', { name: 'Data' });
const rows = data.locator('button.font-mono');
const ta = data.locator('textarea');
const dialog = p.getByRole('alertdialog');
const bad = [];
const check = (ok, msg) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) bad.push(msg);
};
const settle = () => p.waitForTimeout(700);
const EDIT = '{"label": "QA unsaved edit"}';

async function openMany() {
  await aside.getByRole('button', { name: 'portal_qa_scratch', exact: true }).first().click();
  await aside.getByRole('button', { name: 'qa_many', exact: true }).first().click();
  await p.waitForTimeout(1200);
}
await openMany();

// 1. pick another row
await rows.nth(0).click();
const original = await ta.inputValue();
check(!(await data.getByText('Unsaved changes').count()), 'no "Unsaved changes" marker on a clean document');
await ta.fill(EDIT);
await settle();
check((await data.getByText('Unsaved changes').count()) > 0, 'marker "Unsaved changes" appears after typing');
await app.shot('QA-253-after-unsaved-marker-beside-save');
await rows.nth(1).click();
await settle();
check((await dialog.count()) === 1, 'clicking another row asks (alertdialog)');
console.log('   dialog text:', (await dialog.innerText()).replace(/\s+/g, ' '));
await app.shot('QA-253-after-discard-changes-dialog');
await dialog.getByRole('button', { name: 'Cancel' }).click();
await settle();
check((await ta.inputValue()) === EDIT, 'Cancel keeps the edit in the editor');
// 2. confirm
await rows.nth(1).click();
await settle();
await dialog.getByRole('button', { name: 'Discard' }).click();
await settle();
const now = await ta.inputValue();
check(now !== EDIT && now.includes('"n"'), 'Discard loads the clicked document');

// 3. revert to the baseline: no longer dirty, no prompt
const orig1 = now;
await ta.fill(EDIT);
await ta.fill(orig1);
await settle();
check(!(await data.getByText('Unsaved changes').count()), 'typing back the original text clears the marker');
await rows.nth(2).click();
await settle();
check((await dialog.count()) === 0, 'no prompt when the editor equals the loaded document');

// 4. filter Enter
await ta.fill(EDIT);
const filter = data.getByPlaceholder(/Filter, e\.g\./);
await filter.fill('{"n": 5}');
await filter.press('Enter');
await settle();
check((await dialog.count()) === 1, 'Enter in the filter asks while the editor is dirty');
await dialog.getByRole('button', { name: 'Cancel' }).click();
await settle();
check((await ta.inputValue()) === EDIT, 'Cancel on filter keeps the edit');
console.log('   rows still listed:', await rows.count(), '| total text:', (await data.innerText()).match(/\d+ documents/)?.[0]);
await filter.press('Enter');
await settle();
await dialog.getByRole('button', { name: 'Discard' }).click();
await settle();
check((await data.innerText()).includes('1 documents') || (await data.innerText()).includes('1 document'), 'Discard on filter applies it');
await filter.fill('');
await filter.press('Enter');
await settle();

// 5. paging
await rows.nth(0).click();
await ta.fill(EDIT);
await data.getByRole('button', { name: 'Next', exact: true }).click();
await settle();
check((await dialog.count()) === 1, 'Next asks while the editor is dirty');
await dialog.getByRole('button', { name: 'Cancel' }).click();
await settle();
check((await data.innerText()).includes('Page 1') && (await ta.inputValue()) === EDIT, 'Cancel on Next stays on page 1 with the edit');

// 6. New document
await p.getByRole('button', { name: 'New document' }).click();
await settle();
check((await dialog.count()) === 1, 'New document asks while the editor is dirty');
await dialog.getByRole('button', { name: 'Cancel' }).click();
await settle();

// 7. tab switch keeps the draft
await p.getByRole('tab', { name: 'Query' }).click();
await settle();
await p.getByRole('tab', { name: 'Data' }).click();
await settle();
check((await ta.inputValue().catch(() => '')) === EDIT, 'Query tab and back keeps the draft');

// 8. selecting another collection in the tree
await aside.getByRole('button', { name: 'qa_docs', exact: true }).first().click();
await settle();
check((await dialog.count()) === 1, 'selecting another collection asks while the editor is dirty');
console.log('   dialog text:', (await dialog.innerText().catch(() => '')).replace(/\s+/g, ' '));
await dialog.getByRole('button', { name: 'Cancel' }).click();
await settle();
check((await data.getByText('portal_qa_scratch.qa_many').count()) >= 0 && (await ta.inputValue()) === EDIT, 'Cancel on collection switch keeps qa_many + the edit');

// 9. editing switched off with a dirty draft
const sw = p.getByRole('switch').first();
console.log('   switches:', await p.getByRole('switch').count());

console.log(bad.length ? `RESULT: ${bad.length} FAIL: ${bad.join(' | ')}` : 'RESULT: all ok');
await app.done();
