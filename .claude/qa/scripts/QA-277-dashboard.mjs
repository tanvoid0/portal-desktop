// QA-277: the Learned / Activity dashboard: rows are sentences, raw JSON only behind "Show raw", search is a real input.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-277-dashboard.mjs
import { open } from './app.mjs';
const app = await open('settings/learning');
const { page } = app;
await page.waitForTimeout(3000);
const heading = page.getByText('What Portal has learned', { exact: true });
await heading.scrollIntoViewIfNeeded();
await page.waitForTimeout(500);
const bodyText = () => page.locator('main').innerText();
let t = await bodyText();
console.log('raw JSON visible by default (braces or "field"):', /[{}]|"field"|"value"/.test(t.split('What Portal has learned')[1] ?? ''));
const search = page.getByPlaceholder(/search/i).first();
console.log('search input count:', await page.getByPlaceholder(/search/i).count());
const box = await search.boundingBox();
console.log('search box size:', box && `${Math.round(box.width)}x${Math.round(box.height)}`, 'tag:', await search.evaluate((e) => e.tagName));
console.log('shot', await app.shot('QA-277-after-learned-tab-top'));
// Show raw
const raws = page.getByRole('button', { name: 'Show raw' });
console.log('Show raw buttons:', await raws.count());
await raws.first().scrollIntoViewIfNeeded();
await raws.first().click();
await page.waitForTimeout(400);
const after = await raws.first().innerText().catch(() => '');
console.log('first raw button now reads:', after || '(replaced)');
console.log('shot', await app.shot('QA-277-after-show-raw-open'));
const pre = await page.locator('main pre').first().innerText().catch(() => '(no pre)');
console.log('raw content:', pre.slice(0, 200));
// search
await search.fill('npm');
await page.waitForTimeout(600);
t = await bodyText();
console.log('search "npm" -> tab count label:', t.match(/Learned \(\d+\)/)?.[0], '| rows containing npm:', (t.match(/npm/gi) || []).length);
console.log('shot', await app.shot('QA-277-after-search-npm'));
await search.fill('zzzzqq');
await page.waitForTimeout(600);
t = await bodyText();
console.log('search nonsense ->', (t.split('What Portal has learned')[1] ?? '').slice(0, 400).replace(/\n+/g, ' | '));
console.log('shot', await app.shot('QA-277-after-search-no-match'));
await search.fill('');
// kind filter
const kind = page.getByRole('combobox').nth(1);
await kind.click();
console.log('kinds:', (await page.getByRole('option').allInnerTexts()).join(' / '));
await page.keyboard.press('Escape');
// Activity tab
await page.getByRole('tab', { name: /Activity/ }).click();
await page.waitForTimeout(600);
console.log('Activity tab text:', ((await bodyText()).split('What Portal has learned')[1] ?? '').slice(0, 500).replace(/\n+/g, ' | '));
console.log('shot', await app.shot('QA-277-after-activity-tab'));
console.log('tabs:', (await page.getByRole('tab').allInnerTexts()).join(' / '));
await app.done();
