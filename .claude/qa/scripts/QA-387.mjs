// QA-387: Kanban cards read "Unknown project" for every task until the project list has loaded (QA-168 only hid the rail rows). Instance 2 (CDP :9223), read-only.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-387.mjs
process.env.CDP_PORT ??= '9223';
process.env.CDP_TIMEOUT ??= '30000';
const { open } = await import('./app.mjs');
const app = await open('tasks?view=kanban');
const { page } = app;
await page.locator('main').first().waitFor({ timeout: 60000 });
await page.reload(); await page.waitForLoadState('load');
const t0 = Date.now();
let shotDone = false;
for (let i = 0; i < 30; i++) {
  const s = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('button[aria-label="Create subtask"]')].filter((b) => b.offsetParent);
    const labels = {};
    for (const b of cards) { const meta = b.parentElement.parentElement.firstElementChild; const t = meta.innerText.replace(/\s+/g, ' ').trim(); const k = /Unknown project/.test(t) ? 'Unknown project' : t ? 'named/other' : '(no project)'; labels[k] = (labels[k] ?? 0) + 1; }
    const railRows = [...document.querySelectorAll('main *')].filter((e) => e.children.length === 0 && ['portal_desktop', 'clean-portfolio', 'agentic-ai'].includes(e.textContent.trim())).length;
    return { cards: cards.length, labels, railOrChipRows: railRows };
  });
  console.log(`t+${((Date.now() - t0) / 1000).toFixed(1)}s`, JSON.stringify(s));
  if (!shotDone && s.cards > 5 && s.labels['Unknown project'] > 5) { shotDone = true; await page.screenshot({ path: new URL('../shots/QA-387-before-cards-say-unknown-project-while-loading.png', import.meta.url).pathname.replace(/^\//, '') }); }
  if (s.cards > 5 && !s.labels['Unknown project'] || (s.labels['Unknown project'] ?? 0) <= 3 && s.cards > 5 && i > 3) break;
  await page.waitForTimeout(1000);
}
await app.done();
