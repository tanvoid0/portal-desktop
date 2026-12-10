// QA-329 live: list the shell choices of the New tab selector and the current tabs. CDP_PORT=9223
import { open, tabsOf } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3000);
console.log('tabs', JSON.stringify(await tabsOf(page)));
await page.getByRole('combobox').first().click();
await page.waitForTimeout(500);
console.log('options', JSON.stringify(await page.getByRole('option').allInnerTexts()));
await page.keyboard.press('Escape');
await app.done();
