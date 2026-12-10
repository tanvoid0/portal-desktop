// Which request answers 403 during Database page use on dev instance 2? (console: "Failed to load resource ... 403")
//   CDP_PORT=9223 node .claude/qa/scripts/QA-403-probe.mjs
import { open } from './app.mjs';
const app = await open('database');
const p = app.page;
const hits = [];
p.on('response', (r) => r.status() >= 400 && hits.push(`${r.status()} ${r.request().method()} ${r.url().slice(0, 200)}`));
p.on('requestfailed', (r) => hits.push(`FAILED ${r.method()} ${r.url().slice(0, 200)} ${r.failure()?.errorText}`));
const aside = p.locator('aside');
await aside.getByRole('button', { name: 'portal_qa_scratch', exact: true }).first().click();
await p.waitForTimeout(1500);
await aside.getByRole('button', { name: 'qa_many', exact: true }).first().click();
await p.waitForTimeout(2500);
console.log(hits.length ? hits.join('\n') : 'no >=400 responses seen');
await app.done();
