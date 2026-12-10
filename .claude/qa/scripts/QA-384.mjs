// QA-384: Kanban card footer: the project label runs into the "Create subtask" (+) button at the 1280px column width. Read-only; instance 2 (CDP :9223).
//   CDP_PORT=9223 node .claude/qa/scripts/QA-384.mjs
process.env.CDP_PORT ??= '9223';
process.env.CDP_TIMEOUT ??= '30000';
const { open } = await import('./app.mjs');
const app = await open('tasks?view=kanban');
const { page } = app;
await page.locator('main').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(5000);
const rows = await page.evaluate(() => [...document.querySelectorAll('button[aria-label="Create subtask"]')].filter((b) => b.offsetParent).map((btn) => {
  const meta = btn.parentElement.parentElement.firstElementChild;
  const b = btn.getBoundingClientRect();
  let right = 0, label = '';
  for (const e of meta.querySelectorAll('*')) { if (e.children.length || !e.textContent.trim()) continue; const r = document.createRange(); r.selectNodeContents(e); const q = r.getBoundingClientRect(); if (q.width && q.right > right && Math.abs(q.top - b.top) < 40) { right = q.right; label = e.textContent.trim(); } }
  return { label, overlapPx: Math.round(right - b.left), footerClipped: meta.scrollWidth > meta.clientWidth };
}));
const bad = rows.filter((r) => r.overlapPx > 0);
console.log(`cards: ${rows.length}, label text reaches into the + button on ${bad.length}`);
const by = {}; rows.forEach((r) => { (by[r.label || "(none)"] ??= new Set()).add(r.overlapPx); }); console.log(JSON.stringify(Object.fromEntries(Object.entries(by).map(([k, v]) => [k, [...v]]))));
await app.done();
