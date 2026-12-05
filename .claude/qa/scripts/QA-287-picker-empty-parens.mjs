// QA-287: Task Project picker prints "spring-boot ()" for same-named projects that have no folder path.
import { open } from './app.mjs';
const app = await open('tasks/create');
const { page } = app;
await page.waitForTimeout(1500);
await page.getByRole('combobox').filter({ hasText: 'No project' }).click();
await page.waitForTimeout(600);
await page.keyboard.type('spring-boot', { delay: 60 });
await page.waitForTimeout(500);
const opts = (await page.getByRole('option').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
console.log('labels ending in "()":', JSON.stringify(opts.filter((t) => /\(\)$/.test(t))));
// Name the shot by outcome: the bug keeps the "before" name, a fixed build gets "after" (shots are kept, never overwritten).
console.log('shot', await app.shot(opts.some((t) => /\(\)$/.test(t)) ? 'QA-287-before-task-project-picker-empty-parentheses' : 'QA-287-after-task-project-picker-script-rerun'));
await page.keyboard.press('Escape');
await app.done();
