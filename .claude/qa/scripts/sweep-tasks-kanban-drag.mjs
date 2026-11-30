// HTML5 drag on the Kanban board with a "QA drag task" fixture. Creates it through the UI, drags it
// to "In Progress", reloads and reports the column. (CDP drag: exercises the web handlers, not the
// native Windows drag path.)
import { open } from './app.mjs';

const app = await open('tasks');
const { page } = app;
await page.getByRole('button', { name: /New Task/ }).first().waitFor({ timeout: 45000 });
await page.waitForTimeout(1500);
if (!(await page.getByText('QA drag task').count())) {
  await page.getByRole('button', { name: /New Task/ }).first().click();
  await page.getByLabel(/Title/).first().fill('QA drag task');
  await page.getByRole('button', { name: 'Create Task' }).last().click();
  await page.waitForTimeout(2000);
}
const columnOf = () =>
  page.evaluate(() => {
    const card = [...document.querySelectorAll('[draggable="true"]')].find((e) => e.textContent.includes('QA drag task'));
    if (!card) return 'no draggable card';
    const x = card.getBoundingClientRect().x;
    const heads = [...document.querySelectorAll('main h2, main h3, main h4')]
      .map((h) => ({ t: h.textContent.trim(), x: h.getBoundingClientRect().x }))
      .filter((h) => h.t && h.x <= x + 5)
      .sort((a, b) => b.x - a.x);
    return heads[0]?.t ?? 'unknown';
  });
if (!page.url().endsWith('/tasks')) await page.goto(new URL('/tasks', page.url()).href);
await page.getByText('QA drag task').first().waitFor({ timeout: 30000 });
await page.waitForTimeout(1500);
console.log('before drag: column', await columnOf());
console.log(await app.shot('sweep-tasks-kanban-qa-card'));
const card = page.locator('[draggable="true"]').filter({ hasText: 'QA drag task' }).first();
const target = page.locator('main').getByRole('heading', { name: /In Progress/i }).first();
const box = await target.boundingBox();
await card.dragTo(page.locator('body'), { targetPosition: { x: box.x + 40, y: box.y + 140 } });
await page.waitForTimeout(2000);
console.log('after drag: column', await columnOf());
await page.reload();
await page.getByText('QA drag task').first().waitFor({ timeout: 30000 });
await page.waitForTimeout(1500);
console.log('after reload: column', await columnOf());
console.log(await app.shot('sweep-tasks-kanban-after-drag'));
await app.done();
