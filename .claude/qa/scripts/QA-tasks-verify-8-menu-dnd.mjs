// Tasks verify 8 (QA-227 / QA-295): context-menu Set status and drag-and-drop on the Kanban board, fixture "QA verify B" (#690), instance 2.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-tasks-verify-8-menu-dnd.mjs
process.env.CDP_PORT ??= '9223';
process.env.CDP_TIMEOUT ??= '30000';
const { open } = await import('./app.mjs');
const app = await open('tasks?view=kanban');
const { page } = app;
const vshot = (name) => page.screenshot({ path: new URL(`../shots/${name}.png`, import.meta.url).pathname.replace(/^\//, '') });
await page.locator('main').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(5000);
const T = 'QA verify B';
const toasts = () => page.locator('[aria-label="Notifications"] [role="alert"]').allInnerTexts().then((a) => a.map((t) => t.replace(/\s+/g, ' ')));
const card = () => page.locator('main').getByText(T, { exact: true }).first();
const statusOf = async () => (await page.getByRole('button', { name: new RegExp('^Move to .*: ' + T + ' [(]currently .*[)]$') }).first().getAttribute('aria-label')).match(/currently (.*)[)]$/)[1];
console.log('start', await statusOf());
// context menu
await card().click({ button: 'right' });
await page.waitForTimeout(700);
const items = await page.getByRole('menuitem').allInnerTexts();
console.log('context menu items:', JSON.stringify(items.map((i) => i.trim())));
await vshot('QA-295-after-context-menu-on-card');
const setStatus = page.getByRole('menuitem', { name: /Set status/ });
if (await setStatus.count()) {
  await setStatus.first().hover(); await page.waitForTimeout(600);
  console.log('submenu items:', JSON.stringify((await page.getByRole('menuitem').allInnerTexts()).map((i) => i.trim())));
  await vshot('QA-295-after-context-menu-set-status-submenu');
  await page.getByRole('menuitem', { name: /^In Progress/ }).first().click();
  await page.waitForTimeout(1500);
  console.log('toasts:', JSON.stringify(await toasts()), '| status now', await statusOf());
  await page.locator('[aria-label="Notifications"]').getByRole('button', { name: /^Undo$/ }).first().click().catch((e) => console.log('no Undo button', e.message.split('\n')[0]));
  await page.waitForTimeout(1500);
  console.log('after Undo status', await statusOf());
} else await page.keyboard.press('Escape');
// drag and drop To Do -> In Progress column
const src = await card().boundingBox();
const head = await page.locator('main').getByText('In Progress', { exact: true }).first().boundingBox();
console.log('src', JSON.stringify(src), 'target heading', JSON.stringify(head));
await page.mouse.move(src.x + 20, src.y + 20);
await page.mouse.down();
await page.mouse.move(src.x + 60, src.y + 40, { steps: 5 });
await page.mouse.move(head.x + 40, head.y + 150, { steps: 15 });
await page.waitForTimeout(400);
await page.mouse.up();
await page.waitForTimeout(1500);
console.log('after drag: toasts', JSON.stringify(await toasts()), '| status now', await statusOf());
await vshot('QA-227-after-drag-to-in-progress-toast');
await page.locator('[aria-label="Notifications"]').getByRole('button', { name: /^Undo$/ }).first().click().catch(() => console.log('no Undo button after drag'));
await page.waitForTimeout(1500);
console.log('after drag Undo status', await statusOf());
await app.done();
