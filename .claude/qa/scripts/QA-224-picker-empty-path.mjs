// QA-224: picker row for a project with no folder path.
import { open } from './app.mjs';
const app = await open('tasks/create');
const { page } = app;
await page.waitForTimeout(1500);
await page.getByRole('combobox').filter({ hasText: 'No project' }).click();
await page.waitForTimeout(500);
const target = page.getByRole('option', { name: /^spring-boot \(\)/ }).first();
await target.scrollIntoViewIfNeeded();
const noPath = (await page.getByRole('option').allInnerTexts()).filter((t) => /\(\)\s*$/.test(t.trim())).length;
console.log('options that end in "()":', noPath, 'of', await page.getByRole('option').count());
console.log('shot', await app.shot('QA-287-before-picker-empty-parentheses'));
await page.keyboard.press('Escape');
await app.done();
