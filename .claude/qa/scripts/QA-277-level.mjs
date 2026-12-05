// QA-277: changing the Level applies without Save (status card follows, survives a reload). Restores Medium at the end.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-277-level.mjs
import { open } from './app.mjs';
const app = await open('settings/learning');
const { page } = app;
await page.waitForTimeout(3000);
const statusLevel = async () => (await page.locator('main').innerText()).match(/Level\s*\n\s*(\w+)\s*\n\s*Last updated/)?.[1];
console.log('status level before:', await statusLevel());
const trigger = page.getByRole('combobox').first();
console.log('combobox count:', await page.getByRole('combobox').count());
await trigger.scrollIntoViewIfNeeded();
await trigger.click();
await page.waitForTimeout(600);
const opts = await page.getByRole('option').allInnerTexts();
console.log('options:\n- ' + opts.map((o) => o.replace(/\s+/g, ' ')).join('\n- '));
console.log('shot', await app.shot('QA-277-after-level-options-open'));
await page.getByRole('option', { name: /^Light/ }).click();
await page.waitForTimeout(1500);
console.log('status level after pick (no Save pressed):', await statusLevel());
console.log('help text:', (await page.locator('main').innerText()).match(/Level\n[^\n]*\n\n([^\n]*)/)?.[1]);
await page.reload(); await page.waitForLoadState('load'); await page.waitForTimeout(3000);
console.log('status level after reload:', await statusLevel());
console.log('shot', await app.shot('QA-277-after-level-light-after-reload'));
// restore
await page.getByRole('combobox').first().scrollIntoViewIfNeeded();
await page.getByRole('combobox').first().click();
await page.getByRole('option', { name: /^Medium/ }).click();
await page.waitForTimeout(1500);
console.log('restored:', await statusLevel());
await app.done();
