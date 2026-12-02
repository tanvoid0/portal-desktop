// Evidence that the app-wide Database Explorer defects filed for MongoDB (QA-241, 243, 246-249, 251-253) also hit the Redis pane.
//
//   CDP_PORT=9223 node .claude/qa/scripts/redis-also-affects.mjs       (QA container, logical db 6, keys qa:r2x:*)
import { openDb, selectDb, shotOf, setEditing } from './redis-ui.mjs';
import { cli, pipe } from './redis-fixture.mjs';

const c6 = (...a) => cli('-n', '6', ...a);
pipe(6, [
  ['SET', 'qa:r2x:big', 'x'.repeat(300000)], ['SET', 'qa:r2x:small', 'tiny'], ['SET', 'qa:r2x:other', 'other'],
  ...Array.from({ length: 600 }, (_, i) => ['SET', `qa:r2x:k${i}`, 'v']),
]);
const app = await openDb({ width: 1280, height: 800 });
const { page } = app;
await setEditing(page, 'portal-qa-redis', true);
await selectDb(page, 'portal-qa-redis', 6);
await page.waitForSelector('section button.font-mono');
const pat = page.getByPlaceholder(/^Pattern/);
await pat.fill('qa:r2x:[bso]*'); await pat.press('Enter'); await page.waitForTimeout(800);
const row = (k) => page.locator('section button.font-mono', { has: page.locator('span', { hasText: new RegExp(`^${k}$`) }) }).first();
const ta = page.locator('section textarea').first();
const dlg = page.locator('[role=alertdialog]');

// QA-241: textarea grows with the value
await row('qa:r2x:big').click(); await page.waitForTimeout(800);
const m = await page.evaluate(() => { const t = document.querySelector('section textarea'); const s = [...document.querySelectorAll('section button')].find((b) => b.textContent.trim() === 'Save'); return { h: Math.round(t.getBoundingClientRect().height), saveTop: Math.round(s.getBoundingClientRect().top + scrollY) }; });
console.log(`QA-241 (Redis): 300,000-byte string -> textarea ${m.h}px tall (rows=14), Save button ${m.saveTop}px down a ${800}px viewport`);

// QA-253: unsaved text lost when another row is clicked, or New key
await row('qa:r2x:small').click(); await page.waitForTimeout(500);
await ta.fill('unsaved draft');
await row('qa:r2x:other').click(); await page.waitForTimeout(400);
await row('qa:r2x:small').click(); await page.waitForTimeout(500);
console.log('QA-253 (Redis): draft typed, another row clicked, back ->', JSON.stringify(await ta.inputValue()), '(no prompt was shown; dialog open:', await dlg.count() + ')');

// QA-248: names, selection state, tab stops
const a11y = await page.evaluate(() => {
  const sel = [...document.querySelectorAll('section button.font-mono')].find((b) => b.className.includes('bg-secondary'));
  const t = document.querySelector('section textarea');
  return { selectedAttrs: sel ? [sel.getAttribute('aria-pressed'), sel.getAttribute('aria-current'), sel.getAttribute('aria-selected')] : null, textareaName: t.getAttribute('aria-label') || t.getAttribute('aria-labelledby') || null };
});
await pat.fill('qa:r2x:*'); await pat.press('Enter'); await page.waitForTimeout(800);
await page.locator('section button.font-mono').first().click(); await page.waitForTimeout(400);
await page.getByPlaceholder(/^Pattern/).focus();
let n = 0;
for (; n < 900; n++) { await page.keyboard.press('Tab'); if (await page.evaluate(() => document.activeElement.tagName === 'TEXTAREA')) break; }
console.log(`QA-248 (Redis): selected row aria-pressed/current/selected = ${JSON.stringify(a11y.selectedAttrs)}; textarea accessible name = ${JSON.stringify(a11y.textareaName)}; Tab presses from the pattern box to the editor with ${await page.locator('section button.font-mono').count()} rows listed: ${n + 1}`);

// QA-247: Query tab
await page.getByRole('tab', { name: 'Query' }).click();
await page.getByPlaceholder('SELECT * FROM ...').fill('SELECT name FROM sqlite_master LIMIT 2');
await page.getByRole('button', { name: 'Run' }).click(); await page.waitForTimeout(1200);
console.log('QA-247 (Redis): Query tab with a Redis key selected ran SQL and answered:', (await page.getByRole('tabpanel').innerText()).replace(/\n+/g, ' | ').slice(0, 90));
await page.getByRole('tab', { name: 'Data' }).click();

// QA-243: error toasts stack and cover the dialog
await page.getByRole('button', { name: 'New key' }).click();
for (let i = 0; i < 3; i++) {
  await page.getByPlaceholder('Key').fill('qa:r2x:small');
  await page.getByPlaceholder('Value').fill('dup');
  await page.getByRole('button', { name: 'Create' }).click(); await page.waitForTimeout(400);
  await dlg.getByRole('button', { name: 'Confirm' }).click(); await page.waitForTimeout(700);
}
await page.getByRole('button', { name: 'Create' }).click(); await page.waitForTimeout(500);
const covered = await page.evaluate(() => { const b = [...document.querySelectorAll('[role=alertdialog] button')].find((x) => x.textContent.trim() === 'Confirm'); const r = b.getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { toasts: document.querySelectorAll('[role=alert]').length, coveredBy: b.contains(top) ? null : (top.closest('[role=alert]') ? 'a toast' : top.tagName) }; });
console.log('QA-243 (Redis): 3 refused creates ->', JSON.stringify(covered), '(Confirm button of the next dialog covered by:', covered.coveredBy + ')');
console.log('   shot', await shotOf(page, 'QA-243-also-redis-three-toasts-over-confirm-dialog'));
await page.keyboard.press('Escape');

// QA-251: 800 px
await page.setViewportSize({ width: 800, height: 700 }); await page.waitForTimeout(600);
const w = await page.evaluate(() => ({ section: Math.round(document.querySelector('section').getBoundingClientRect().width), list: Math.round(document.querySelector('section .max-h-\\[calc\\(100vh-18rem\\)\\]').getBoundingClientRect().width) }));
console.log(`QA-251 (Redis): at 800 px the Data section is ${w.section}px wide (key list ${w.list}px)`);
await page.setViewportSize({ width: 1280, height: 800 });

c6('del', ...cli('-n', '6', '--scan', '--pattern', 'qa:r2x:*').split('\n').filter(Boolean).slice(0, 700));
await app.done();
