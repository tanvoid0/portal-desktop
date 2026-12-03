// QA-241 extra: the Mongo "New document" editor with a 400 KB paste stays bounded and Insert stays reachable.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-241c-mongo-new-document-paste.mjs   (nothing is inserted)
import { open } from './app.mjs';
import { DB } from './mongo-fixture.mjs';
import { pass } from './dbx-verify.mjs';
const app = await open('database'); const p = app.page;
await p.waitForTimeout(2500);
await p.locator('aside').getByRole('button', { name: DB, exact: true }).first().click(); await p.waitForTimeout(400);
await p.locator('aside').getByRole('button', { name: 'qa_docs', exact: true }).first().click(); await p.waitForTimeout(700);
const data = p.getByRole('tabpanel', { name: 'Data' });
await data.getByRole('button', { name: 'New document' }).click(); await p.waitForTimeout(300);
await data.locator('textarea').evaluate((el) => { el.value = '{"big":"' + 'q'.repeat(400000) + '"}'; el.dispatchEvent(new Event('input', { bubbles: true })); });
await p.waitForTimeout(600);
const m = await p.evaluate(() => { const ta = document.querySelector('[role=tabpanel][data-state=active] textarea'); const b = [...document.querySelectorAll('[role=tabpanel][data-state=active] button')].find((x) => /Insert|Create/.test(x.textContent)); return { taH: Math.round(ta.getBoundingClientRect().height), btnTop: Math.round(b.getBoundingClientRect().top), vh: innerHeight }; });
console.log(pass(m.taH >= 190 && m.taH <= 645 && m.btnTop < m.vh, 'Mongo New document textarea with a 400 KB paste is bounded, Insert on screen', JSON.stringify(m)));
console.log('shot', await app.shot('QA-241-after-mongo-new-document-400kb-paste'));
await data.locator('textarea').evaluate((el) => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
await app.done();
