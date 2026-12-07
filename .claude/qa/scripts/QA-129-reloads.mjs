// QA-129 round 3: "Runs with" must read the right detected manager on every direct load.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-129-reloads.mjs [loads=20]
// Needs projects "QA cargo", "QA pnpm" and "QA bare" (a folder with no manifest).
// Records every value the select shows during each load, then reads it once the catalog is up.
import { open } from './app.mjs';

const N = Number(process.argv[2] ?? 20);
const app = await open('');
const { page } = app;
const all = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('get_all_projects'));
const want = {
  'QA cargo': { select: null, ready: 'cargo test' },
  'QA pnpm': { select: 'Auto (detected: pnpm)', ready: 'pnpm run test' },
  'QA bare': { select: 'Auto (default: npm)', ready: 'Smart defaults' },
};
await page.addInitScript(() => {
  window.__qaSeen = new Set();
  new MutationObserver(() => {
    const el = document.getElementById('actions-package-manager');
    if (el) window.__qaSeen.add(el.innerText.trim());
  }).observe(document, { subtree: true, childList: true, characterData: true });
});
let bad = 0;
for (const [name, w] of Object.entries(want)) {
  const p = all.find((x) => x.name === name);
  if (!p) throw new Error(`missing fixture project ${name}`);
  await page.goto(new URL(`/projects/${p.id}?tab=actions`, page.url()).href);
  for (const how of ['reload', 'Refresh page']) {
    const seen = {};
    const transient = new Set();
    for (let i = 0; i < N; i++) {
      await page.evaluate(() => window.__qaSeen?.clear());
      if (how === 'reload') await page.reload();
      else await page.getByRole('button', { name: 'Refresh page' }).click();
      await page.waitForTimeout(800);
      await page.locator('main').getByText(w.ready).filter({ visible: true }).first().waitFor({ timeout: 30000 });
      await page.waitForTimeout(1200);
      const select = (await page.locator('#actions-package-manager').count())
        ? (await page.locator('#actions-package-manager').innerText()).trim()
        : null;
      for (const v of await page.evaluate(() => [...(window.__qaSeen ?? [])])) if (v !== w.select) transient.add(v);
      const key = `${select ?? '(no select)'}${select === w.select ? '' : '  <-- WRONG'}`;
      seen[key] = (seen[key] ?? 0) + 1;
      if (select !== w.select) bad++;
    }
    console.log(`${name} / ${how} x${N}:`, JSON.stringify(seen), transient.size ? `other values shown while loading: ${JSON.stringify([...transient])}` : '');
  }
  const text = await page.locator('main').innerText();
  console.log(`  commands: ${[...new Set([...text.matchAll(/^(?:cargo|pnpm|npm|yarn|bun) [^\n]{0,40}$/gm)].map((m) => m[0]))].join(' ; ') || '(none)'}`);
  await app.shot(`QA-129-after-round3-${name.replace('QA ', '')}-after-reloads`);
}
console.log(bad ? `WRONG on ${bad} loads` : 'every load was right');
await app.done();
