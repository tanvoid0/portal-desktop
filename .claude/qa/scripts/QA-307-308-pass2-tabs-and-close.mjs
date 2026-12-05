// QA-307/308 second pass helper: list the tabs; close the ones whose ids are given (only tabs a QA script opened).
//   CDP_PORT=9223 node .claude/qa/scripts/QA-307-308-pass2-tabs-and-close.mjs [tabId ...]
import { open, tabsOf, closeTab } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3000);
for (const id of process.argv.slice(2)) { const t = (await tabsOf(page)).find((x) => x.id === id); if (t) { await closeTab(page, t); console.log('closed', JSON.stringify(t)); } else console.log('no tab', id); }
console.log('tabs now', JSON.stringify(await tabsOf(page)));
await app.done();
