// QA-216 evidence: Run details of a stored interleaved run, Output scrolled to the top.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-216-shot-scrambled.mjs <execution id> <shot name>
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';
const [id, name] = process.argv.slice(2);
const app = await open(`pipeline-runs/${id}`);
const { page } = app;
await page.getByText('Run details').first().waitFor({ timeout: 30000 });
await page.waitForTimeout(2500);
await page.evaluate(() => { const pre = document.querySelector('main pre'); pre.scrollTop = 0; pre.style.maxHeight = '520px'; });
await page.waitForTimeout(500);
console.log('shot', await app.shot(name));
await app.done();
