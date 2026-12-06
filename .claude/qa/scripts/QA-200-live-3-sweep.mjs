// QA-200 live 3: visit routes, scan every red text / red surface on screen in dark and light. Read only.
//   node .claude/qa/scripts/QA-200-live-3-sweep.mjs [route ...]
import { connect, setTheme, go, scan, shot } from './QA-200-live-lib.mjs';
const app = await connect(); const { page } = app;
await page.locator('main').first().waitFor({ timeout: 60000 });
const routes = process.argv.slice(2).map((r) => r.replace(/^\/*/, '/'));
for (const route of routes) {
  await go(page, route);
  await page.waitForTimeout(2500);
  const line = {};
  for (const dark of [true, false]) {
    await setTheme(page, dark);
    const rows = await scan(page);
    const seen = new Map();
    for (const r of rows) seen.set(`${r.kind}|${r.fg}|${r.bg}|${r.opacity}`, { ...r, n: (seen.get(`${r.kind}|${r.fg}|${r.bg}|${r.opacity}`)?.n ?? 0) + 1 });
    line[dark ? 'dark' : 'light'] = [...seen.values()];
  }
  console.log(`== ${route}: ${line.dark.length} distinct red pairs`);
  for (const t of ['dark', 'light']) for (const r of line[t]) console.log(`  ${t} ${r.ratio >= 4.5 ? 'ok' : 'FAIL'} ${r.ratio} ${r.kind} fg(${r.fg}) bg(${r.bg}) x${r.n}${r.opacity < 1 ? ' opacity=' + r.opacity : ''} ${r.size} "${r.text.slice(0, 40)}"`);
}
await app.done();
