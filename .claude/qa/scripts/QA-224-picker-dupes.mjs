// QA-224: how the Project picker shows same-named projects (hearth, mecha, portal_web) and whether it can be searched by typing.
import { open } from './app.mjs';
const app = await open('tasks/create');
const { page } = app;
await page.waitForTimeout(1500);
await page.getByRole('combobox').filter({ hasText: 'No project' }).click();
await page.waitForTimeout(500);
const texts = (await page.getByRole('option').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim());
for (const n of ['hearth', 'mecha', 'portal_web', 'nutri-flex', 'spring-boot']) console.log(n, '->', JSON.stringify(texts.filter((t) => t.startsWith(n))));
await page.getByRole('option', { name: /^hearth/ }).first().scrollIntoViewIfNeeded();
console.log('shot', await app.shot('QA-224-after-project-picker-same-named'));
await page.keyboard.type('QA R', { delay: 80 });
await page.waitForTimeout(500);
console.log('after typing "QA R": focused option:', await page.evaluate(() => document.activeElement?.innerText?.replace(/\s+/g, ' ') ?? ''));
await page.keyboard.press('Escape');
await app.done();
