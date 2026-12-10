// Tasks verify 7 (QA-227 / QA-295): status moves on the Kanban board for the fixture "QA verify A" (#691), instance 2 (CDP :9223).
// Card icon -> toast "Moved to <status>" with Undo; Undo restores; chain To Do > In Progress > Completed > Cancelled.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-tasks-verify-7-board-moves.mjs
process.env.CDP_PORT ??= '9223';
process.env.CDP_TIMEOUT ??= '30000';
const { open } = await import('./app.mjs');
const app = await open('tasks?view=kanban');
const { page } = app;
const vshot = (name) => page.screenshot({ path: new URL(`../shots/${name}.png`, import.meta.url).pathname.replace(/^\//, '') });
let bad = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) bad++; };
await page.locator('main').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(5000);
const T = 'QA verify A';
const moveBtn = () => page.getByRole('button', { name: new RegExp('^Move to .*: ' + T + ' [(]currently .*[)]$') });
const toasts = () => page.locator('[aria-label="Notifications"] [role="alert"]').allInnerTexts().then((a) => a.map((t) => t.replace(/\s+/g, ' ')));
const colOf = () => page.evaluate((T) => {
  const el = [...document.querySelectorAll('main *')].find((e) => e.children.length === 0 && e.textContent.trim() === T);
  if (!el) return 'not on board';
  const x = el.getBoundingClientRect().x;
  const heads = [...document.querySelectorAll('main *')].filter((e) => /^(To Do|In Progress|Completed|Cancelled)$/.test((e.firstChild?.nodeType === 3 ? e.firstChild.textContent : '').trim()) && e.getBoundingClientRect().y < 260);
  const best = heads.map((h) => ({ n: h.textContent.trim(), d: Math.abs(h.getBoundingClientRect().x - x) })).sort((a, b) => a.d - b.d)[0];
  return best?.n;
}, T);
console.log('fixture button name:', JSON.stringify(await moveBtn().first().getAttribute('aria-label').catch(() => null)), 'title:', JSON.stringify(await moveBtn().first().getAttribute('title').catch(() => null)));
check((await moveBtn().count()) === 1, 'one status button for the fixture, named "Move to ...: title (currently ...)"');
console.log('column at start:', await colOf());

// 1) first move, toast, Undo
const START = (await moveBtn().first().getAttribute('aria-label')).match(/currently (.*)[)]$/)[1];
console.log('start status', START);
await moveBtn().click();
await page.waitForTimeout(1200);
console.log('toasts after move 1:', JSON.stringify(await toasts()));
check((await toasts()).some((t) => /Moved to /.test(t) && /Undo/.test(t)), 'toast "Moved to <status>" with Undo');
console.log('column after move 1:', await colOf());
await vshot('QA-295-after-move-toast-with-undo');
await page.locator('[aria-label="Notifications"]').getByRole('button', { name: /^Undo$/ }).first().click();
await page.waitForTimeout(1800);
console.log('toasts after Undo:', JSON.stringify(await toasts()));
console.log('column after Undo:', await colOf(), '| button now:', await moveBtn().first().getAttribute('aria-label'));
check((await moveBtn().first().getAttribute('aria-label')).includes('currently ' + START), 'Undo put it back in ' + START);
await vshot('QA-295-after-undo-back-in-todo');

// 2) chain
for (const [from, to] of [['x', 'In Progress'], ['x', 'Completed'], ['x', 'Cancelled'], ['x', 'To Do']]) {
  const before = await moveBtn().count();
  if (!before) { console.log(`(${from}) card no longer on the board (archived?)`); break; }
  const label = await moveBtn().first().getAttribute('aria-label');
  console.log(`-- press at ${from}: "${label}"`);
  await moveBtn().first().click();
  await page.waitForTimeout(1500);
  const t = await toasts();
  console.log(`   toasts: ${JSON.stringify(t)}  column now: ${await colOf()}`);
  if (to !== 'Cancelled') await vshot(`QA-295-after-move-to-${to.toLowerCase().replace(' ', '-')}`);
  await page.waitForTimeout(500);
}
console.log('fixture on board at end:', await moveBtn().count(), 'column', await colOf());
await app.done();
process.exitCode = bad ? 1 : 0;
console.log(bad ? `${bad} FAILED` : 'ALL PASS');
