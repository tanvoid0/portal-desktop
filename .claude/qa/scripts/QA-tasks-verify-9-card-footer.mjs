// Tasks verify 9: does the project label in a Kanban card footer run into the "Create subtask" button at the new column width? Read-only.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-tasks-verify-9-card-footer.mjs
process.env.CDP_PORT ??= '9223';
process.env.CDP_TIMEOUT ??= '30000';
const { open } = await import('./app.mjs');
const app = await open('tasks?view=kanban');
const { page } = app;
await page.locator('main').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(5000);
const rows = await page.evaluate(() => {
  const out = [];
  for (const btn of document.querySelectorAll('button[aria-label="Create subtask"]')) {
    if (!btn.offsetParent) continue;
    const footer = btn.parentElement.parentElement; // row holding meta + actions
    const meta = footer.firstElementChild;
    const b = btn.getBoundingClientRect();
    const items = [...meta.querySelectorAll('*')].filter((e) => e.children.length === 0 && e.textContent.trim());
    // right-most text rect in the meta block
    const rect = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
    let right = 0, label = '';
    for (const e of items) { const r = rect(e); if (r.width && r.right > right && Math.abs(r.top - b.top) < 40) { right = r.right; label = e.textContent.trim(); } }
    const mr = meta.getBoundingClientRect();
    out.push({ label: label.slice(0, 24), textRight: Math.round(right), btnLeft: Math.round(b.left), gap: Math.round(b.left - right), metaOverflow: meta.scrollWidth > meta.clientWidth, metaRight: Math.round(mr.right), cardTitle: (footer.closest('[draggable], [data-card], div')?.innerText || '').split('\n')[0].slice(0, 30) });
  }
  return out;
});
console.log('visible cards:', rows.length);
console.log('gap < 4px (text touches or runs under the + button):', rows.filter((r) => r.gap < 4).length);
rows.filter((r) => r.gap < 4).slice(0, 8).forEach((r) => console.log(' ', JSON.stringify(r)));
const byLabel = {}; rows.forEach((r) => { (byLabel[r.label] ??= []).push(r.gap); }); console.log('gaps by label:', JSON.stringify(byLabel));
console.log('sample gaps:', JSON.stringify(rows.slice(0, 8).map((r) => r.gap)));
// clip of first To Do card at 1280
const idx = Math.max(0, rows.findIndex((r) => /Unknown project/.test(r.label)));
console.log('clip card index (Unknown project):', idx);
const first = page.locator('button[aria-label="Create subtask"]').nth(idx);
await first.scrollIntoViewIfNeeded(); await page.waitForTimeout(500);
const box = await first.boundingBox();
await page.screenshot({ path: new URL('../shots/QA-384-before-card-footer-unknown-project-label-runs-into-plus-button.png', import.meta.url).pathname.replace(/^\//, ''), clip: { x: box.x - 330, y: box.y - 20, width: 420, height: 60 } });
await app.done();
