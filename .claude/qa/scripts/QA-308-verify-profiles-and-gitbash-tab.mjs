// QA-307/308 verification: list the profile dropdown, then open a Git Bash tab and screenshot the prompt.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-308-verify-profiles-and-gitbash-tab.mjs   (dev instance 2). Leaves the Git Bash tab open (next scripts use it); prints its id.
import { open, rpc, tabsOf, newTab } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(4000);
await page.getByRole('combobox').first().click();
await page.waitForTimeout(500);
const opts = await page.getByRole('option').allInnerTexts();
console.log('profile options:', JSON.stringify(opts));
console.log('shot', await app.shot('QA-308-after-profile-dropdown'));
await page.keyboard.press('Escape');
const tab = await newTab(page, 'Git Bash');
console.log('tab', JSON.stringify(tab));
console.log('shot', await app.shot('QA-308-after-gitbash-tab-prompt'));
await app.done();
