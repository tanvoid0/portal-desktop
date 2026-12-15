// QA-231 verify: runs of deleted projects keep the folder name with a "removed" badge; live project rows unchanged;
// search matches the folder name; row menu has no "Open project" for a removed run.
//   node .claude/qa/scripts/QA-231-verify.mjs
import { open } from './app.mjs';
const app = await open('pipeline-runs');
const { page } = app;
await page.locator('main h1').first().waitFor({ timeout: 45000 });
await page.getByText('qa-verify-gone-one').first().waitFor({ timeout: 30000 }).catch(() => console.log('NO folder-name label for the removed project'));
await page.waitForTimeout(1500);
const rows = async () => (await page.locator('main').innerText()).split('\n').map((s) => s.trim()).filter(Boolean).join(' | ');
console.log('rows:', (await rows()).slice(0, 1400));
console.log('shot', await app.shot('QA-231-after-removed-runs-keep-folder-name'));

// search by folder name
await page.getByPlaceholder(/Search by project/).fill('gone-two');
await page.waitForTimeout(800);
console.log('search "gone-two":', (await rows()).slice(0, 400));
await page.getByPlaceholder(/Search by project/).fill('');

// badge tooltip
const badge = page.getByText('removed', { exact: true }).first();
await badge.hover();
await page.waitForTimeout(900);
console.log('tooltip:', await page.locator('[role="tooltip"], [data-slot="tooltip-content"]').allInnerTexts());
console.log('shot', await app.shot('QA-231-after-removed-badge-tooltip'));

// row menus
const menuOf = async (locator) => {
  await locator.click({ button: 'right' });
  await page.waitForTimeout(500);
  const items = (await page.getByRole('menuitem').allInnerTexts()).map((s) => s.trim());
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  return items;
};
const removedRow = page.locator('main button, main [role="button"], main li').filter({ hasText: 'qa-verify-gone-one' }).first();
console.log('menu (removed run):', JSON.stringify(await menuOf(removedRow)));
const liveRow = page.locator('main button, main [role="button"], main li').filter({ hasText: 'QA Verify Runs' }).first();
console.log('menu (live run):   ', JSON.stringify(await menuOf(liveRow)));
await app.done();
