// QA-208 round 2, direct project-to-project navigation (no list in between, so the page component is reused):
// A Terminal tab -> B overview -> A overview, by client-side link clicks. Needs the "QA V2 Shell A/B" projects from QA-208-verify-round2.mjs.
//   node .claude/qa/scripts/QA-208-verify-round2-direct.mjs
import { open } from './app.mjs';
import { dismissVault } from './util.mjs';
const app = await open('projects');
const { page } = app;
const rpc = (cmd, args = {}) => page.evaluate(async ([c, a]) => { const r = await fetch('/rpc/' + c, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(a) }); return r.ok ? await r.json() : null; }, [cmd, args]);
const all = await rpc('get_all_projects');
const A = all.find((p) => p.name === 'QA V2 Shell A'), B = all.find((p) => p.name === 'QA V2 Shell B');
if (!A || !B) throw new Error('fixtures QA V2 Shell A/B missing');
const tabs = () => page.evaluate(() => { const s = JSON.parse(localStorage.getItem('portal-terminal-state') ?? '{}'); const o = { A: [], B: [] }; for (const t of s.tabs ?? []) { const d = t.workingDirectory ?? ''; if (d.includes('shell-a')) o.A.push(t.title); else if (d.includes('shell-b')) o.B.push(t.title); } return JSON.stringify(o); });
const xterms = () => page.locator('.xterm, [class*="xterm"]').count();
const spaGo = async (path) => { await page.evaluate((p) => { window.__qaMarker = 1; const a = document.createElement('a'); a.href = p; a.id = 'qa-spa-link'; a.textContent = 'qa'; document.body.appendChild(a); a.click(); a.remove(); }, path); await page.waitForTimeout(4000); console.log('  (client-side navigation, no page reload:', await page.evaluate(() => window.__qaMarker === 1), ')'); };
await page.goto(new URL(`/projects/${A.id}`, page.url()).href);
await dismissVault(page, 1000);
await page.getByText('QA V2 Shell A').first().waitFor({ timeout: 30000 });
await page.waitForTimeout(3000);
console.log('A overview (full load) | tabs', await tabs(), '| xterm', await xterms());
await page.getByRole('tab', { name: /^Terminal/ }).click();
await page.waitForTimeout(4000);
console.log('A Terminal tab        | tabs', await tabs(), '| xterm', await xterms());
await spaGo(`/projects/${B.id}`);
console.log('B overview (spa link)  ', new URL(page.url()).pathname, '| tabs', await tabs(), '| xterm', await xterms(), '(no record for B, no terminal expected)');
await spaGo(`/projects/${A.id}`);
console.log('A overview (spa link)  ', new URL(page.url()).pathname, '| tabs', await tabs(), '| xterm', await xterms(), '(A unchanged, no terminal on the overview)');
await app.done();
