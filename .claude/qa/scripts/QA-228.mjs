// QA-228 verify: project page tab strip vs Details rail at 1024x600, with/without Apps tab.
// Usage: node .claude/qa/scripts/QA-228.mjs <projectId> <label>
import { open } from './app.mjs';
const [id = '39', label = 'plain'] = process.argv.slice(2);
const app = await open(`projects/${id}`, { width: 1024, height: 600 });
const { page } = app;
await page.waitForTimeout(4000);
async function report(tag) {
  const tabs = await page.getByRole('tab').evaluateAll((ts) => ts.map((t) => { const r = t.getBoundingClientRect(); return `${t.textContent.trim()}[${Math.round(r.left)}-${Math.round(r.right)}]`; }));
  const rail = page.getByRole('complementary').or(page.locator('[data-slot=responsive-panel], aside')).first();
  const railBox = await rail.boundingBox().catch(() => null);
  const dets = page.getByRole('button', { name: /Project details|Details/ });
  const dialog = await page.getByRole('dialog').count();
  console.log(`${tag}: tabs ${tabs.join(' ')} | rail left=${railBox ? Math.round(railBox.x) : 'none'} | Details button visible=${(await dets.count()) ? await dets.first().isVisible() : false} | dialog open=${dialog}`);
  const strip = await page.getByRole('tablist').evaluate((e) => { const r = e.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), scrollW: e.scrollWidth, clientW: e.clientWidth }; });
  console.log('   tablist', strip);
}
await report(`${label} 1024x600`);
console.log('shot', await app.shot(`QA-228-after-${label}-1024x600`));
const details = page.getByRole('button', { name: 'Project details' });
if (await details.count() && await details.first().isVisible()) {
  await details.first().click();
  await page.waitForTimeout(700);
  await report(`${label} 1024 sheet open`);
  console.log('shot', await app.shot(`QA-228-after-${label}-details-sheet`));
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.waitForTimeout(900);
  await report(`${label} widened 1400`);
  console.log('shot', await app.shot(`QA-228-after-${label}-widened-docked`));
  await page.setViewportSize({ width: 1024, height: 600 });
  await page.waitForTimeout(900);
  await report(`${label} narrowed again 1024 (Sheet must stay closed)`);
  console.log('shot', await app.shot(`QA-228-after-${label}-renarrowed`));
} else console.log('no Details button visible at 1024 — rail docked?');
await app.done();
