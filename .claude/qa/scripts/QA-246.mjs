// QA-246: a MongoDB source with a database of many collections has no filter and cannot be
// collapsed, so it buries every other source (UX-022 fixed this for SQL tables only).
//   CDP_PORT=9223 node .claude/qa/scripts/QA-246.mjs
// Uses the owner's real `portal` database READ-ONLY (listing collections only).
import { open } from './app.mjs';

const app = await open('database');
const p = app.page;
const aside = p.locator('aside');
await p.waitForTimeout(2500);
await aside.getByRole('button', { name: 'portal', exact: true }).first().click();
await p.waitForTimeout(1500);

const collections = await aside.locator('button:has(svg) span.truncate').count();
const filters = await aside.getByRole('textbox').count();
const collapse = await aside.getByRole('button', { name: /MongoDB \(SDK service\) tables/ }).count();
const sqliteY = await aside
  .getByText('Portal (this app)', { exact: true })
  .evaluate((el) => Math.round(el.getBoundingClientRect().top - el.closest('aside').getBoundingClientRect().top));
console.log(`collections listed: ~${collections}; filter inputs in the sidebar: ${filters} (the one for the SQLite tables only); collapse control on the Mongo source: ${collapse}`);
console.log(`the SQLite source starts ${sqliteY}px below the top of the sidebar (visible height ${await aside.evaluate((e) => e.clientHeight)}px)`);
console.log(await app.shot('QA-246-before-130-collections-bury-other-sources'));
await aside.evaluate((el) => (el.scrollTop = el.scrollHeight));
console.log(await app.shot('QA-246-before-130-collections-scrolled-to-end'));
console.log(collapse === 0 && sqliteY > 1500 ? 'BUG: no way to collapse/search a 130-collection Mongo database' : 'ok');
await app.done();
