// QA-248: Mongo pane accessibility - unnamed JSON editor, placeholder-only filter name,
// selection not exposed, one tab stop per document before the editor.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-248.mjs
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
await data.locator('button.font-mono').nth(1).click();

const snap = (await data.ariaSnapshot()).split('\n');
console.log(snap.filter((l) => /textbox|Save|Next/.test(l)).map((l) => l.slice(0, 110)).join('\n'));
const sel = await data.locator('button.font-mono').nth(1).evaluate((el) => ({ pressed: el.getAttribute('aria-pressed'), current: el.getAttribute('aria-current'), selected: el.getAttribute('aria-selected') }));
console.log('selected document row ARIA state:', JSON.stringify(sel));
const colSel = await aside.getByRole('button', { name: 'qa_many', exact: true }).first().evaluate((el) => ({ pressed: el.getAttribute('aria-pressed'), current: el.getAttribute('aria-current') }));
console.log('selected collection button ARIA state:', JSON.stringify(colSel));

// tab stops between the filter box and the JSON editor
await data.getByPlaceholder(/Filter, e\.g\./).focus();
let stops = 0;
for (let i = 0; i < 80; i++) {
  await p.keyboard.press('Tab');
  stops++;
  if (await p.evaluate(() => document.activeElement?.tagName === 'TEXTAREA')) break;
}
console.log(`Tab presses from the filter box to the JSON editor: ${stops}`);
console.log(await app.shot('QA-248-before-mongo-pane-a11y'));
await app.done();
