// QA-242 verify: sidebar messages for unreachable host, unresolvable host, wrong credentials.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-242-verify-sources.mjs
// Adds throwaway vault sources named "QA mongo ..."; remove with mongo-fixture.mjs --drop-creds.
import { open } from './app.mjs';
import { ensureFixture, ensureQaCredential } from './mongo-fixture.mjs';

await ensureFixture();
await ensureQaCredential('QA mongo wrong auth', { host: '127.0.0.1', port: 27017, engine: 'mongodb', database: 'admin', username: 'qa_nouser' }, 'wrong-pass');
await ensureQaCredential('QA mongo unreachable', { host: '127.0.0.1', port: 27999, engine: 'mongodb', username: '' }, 'x');
await ensureQaCredential('QA mongo no such host', { host: 'qa-no-such-host.invalid', port: 27017, engine: 'mongodb', username: '' }, 'x');

const app = await open('database');
const p = app.page;
const aside = p.locator('aside');
const t0 = Date.now();
const names = ['QA mongo wrong auth', 'QA mongo unreachable', 'QA mongo no such host'];
const seen = {};
while (Date.now() - t0 < 90000 && Object.keys(seen).length < names.length) {
  const side = (await aside.innerText()).replace(/\n\s*\n/g, '\n');
  for (const n of names) {
    if (seen[n]) continue;
    const i = side.indexOf(n);
    if (i < 0) continue;
    const chunk = side.slice(i, i + 400).split('\n').slice(0, 4).join(' | ');
    if (!/Loading/.test(chunk)) seen[n] = { sec: Math.round((Date.now() - t0) / 1000), chunk };
  }
  await p.waitForTimeout(1000);
}
for (const n of names) console.log(`[${n}]`, seen[n] ? `after ${seen[n].sec}s: ${seen[n].chunk}` : 'STILL LOADING after 90s');
const text = Object.values(seen).map((s) => s.chunk).join(' ');
console.log(/Kind:|RawDocumentBuf|Topology|labels:|Error \{|source: |Debug/.test(text) ? 'BUG: raw driver text' : 'ok: no driver debug text');
await aside.evaluate((el) => {
  const nodes = [...el.querySelectorAll('*')].filter((n) => n.textContent?.startsWith('QA mongo wrong auth'));
  nodes[nodes.length - 1]?.scrollIntoView({ block: 'start' });
});
await p.waitForTimeout(500);
console.log(await app.shot('QA-242-after-three-source-errors-in-sidebar'));
await app.done();
