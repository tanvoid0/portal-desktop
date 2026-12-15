// QA-207 round 2: re-detect a registered project's stack (More > Re-detect stack), then list its Actions catalog.
//   node .claude/qa/scripts/QA-207-round2-redetect.mjs <projectId> [shot-name]
import { open } from './app.mjs';
import { dismissVault } from './util.mjs';
const [id, shot] = process.argv.slice(2);
const app = await open(`projects/${id}`);
const { page } = app;
await dismissVault(page, 1500);
await page.getByRole('button', { name: 'More' }).waitFor({ timeout: 60000 });
await page.waitForTimeout(2500);
await page.getByRole('button', { name: 'More' }).click();
await page.getByRole('menuitem', { name: /Re-detect stack/ }).click();
await page.waitForTimeout(4000);
console.log('toasts:', await page.locator('[data-sonner-toast]').allInnerTexts());
await page.goto(new URL(`/projects/${id}?tab=actions`, page.url()).href);
await page.getByText('Install Dependencies').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(6000);
const txt = (await page.locator('main').innerText()).split('\n').map((x) => x.trim()).filter(Boolean).join(' | ');
console.log(txt.slice(txt.indexOf('Actions | Install')).replace(/ \| local \| [^|]+\| /g, ' = ').replace(/ \| Run/g, '').slice(0, 520));
const r = await page.evaluate(async () => (await (await fetch('/rpc/get_all_frameworks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json()).map((f) => f.name).join(', '));
console.log('frameworks table now:', r);
if (shot) { await page.setViewportSize({ width: 1280, height: 1000 }); await page.waitForTimeout(400); console.log('shot', await app.shot(shot)); }
await app.done();
