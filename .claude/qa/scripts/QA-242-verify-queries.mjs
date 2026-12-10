// QA-242 verify: failing filters read as plain sentences (invalid JSON, bad operator, slow query).
//   CDP_PORT=9223 node .claude/qa/scripts/QA-242-verify-queries.mjs
// Read-only, portal_qa_scratch.qa_many. The slow filter takes up to ~35 s on purpose.
import { open } from './app.mjs';
import { ensureFixture } from './mongo-fixture.mjs';

await ensureFixture();
const app = await open('database');
const p = app.page;
const aside = p.locator('aside');
const data = p.getByRole('tabpanel', { name: 'Data' });
const RAW = /Kind: |RawDocumentBuf|Topology|labels: |server response|source: |Error \{|Debug|Error: /;
const bad = [];
const say = (ok, msg) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) bad.push(msg);
};
await aside.getByRole('button', { name: 'portal_qa_scratch', exact: true }).first().click();
await aside.getByRole('button', { name: 'qa_many', exact: true }).first().click();
await p.waitForTimeout(1200);
const filter = data.getByPlaceholder(/Filter, e\.g\./);

async function tryFilter(label, text, waitMs, shotName) {
  await filter.fill(text);
  await filter.press('Enter');
  const t0 = Date.now();
  let msg = '';
  while (Date.now() - t0 < waitMs) {
    await p.waitForTimeout(500);
    const t = (await data.innerText()).replace(/\n+/g, ' | ');
    if (/Query failed/.test(t)) {
      msg = t.slice(t.indexOf('Query failed'));
      break;
    }
  }
  const sec = Math.round((Date.now() - t0) / 100) / 10;
  console.log(`[${label}] after ${sec}s:`, msg || '(no failure shown)');
  if (msg) {
    say(!RAW.test(msg), `${label}: no driver Debug text / "Error: " prefix`);
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth || [...document.querySelectorAll('main, [data-slot=card]')].some((n) => n.scrollWidth > n.clientWidth + 2));
    say(!overflow, `${label}: nothing overflows horizontally`);
  } else say(false, `${label}: expected a failure`);
  if (shotName) console.log(await app.shot(shotName));
  return msg;
}

await tryFilter('invalid JSON', '{bad', 8000, 'QA-242-after-invalid-json-filter');
await tryFilter('unknown operator', '{"a":{"$bogus":1}}', 8000, null);
await tryFilter('bad regex', '{"label":{"$regex":"("}}', 8000, null);
await tryFilter('slow filter (30 s limit)', '{"$where":"sleep(1000) || true"}', 45000, 'QA-242-after-slow-query-timeout');

console.log(bad.length ? `RESULT: ${bad.length} FAIL: ${bad.join(' | ')}` : 'RESULT: all ok');
await app.done();
