// Tasks verify 5 (QA-370 / QA-296 round 2 / QA-297): edit the fixture "QA verify A" (#691) on instance 2 (CDP :9223).
// Checks the saved project/tags/dependency show on the edit form, then removes the last tag and the last dependency chip,
// saves, hard-reloads and reads them back.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-tasks-verify-5-edit-persist.mjs
process.env.CDP_PORT ??= '9223';
process.env.CDP_TIMEOUT ??= '30000';
const { open } = await import('./app.mjs');
const ID = process.env.QA_TASK_ID ?? '691';
const app = await open(`tasks/${ID}/edit`);
const { page } = app;
const vshot = (name) => page.screenshot({ path: new URL(`../shots/${name}.png`, import.meta.url).pathname.replace(/^\//, '') });
let bad = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) bad++; };
const state = () => page.evaluate(() => ({
  title: document.querySelector('#title')?.value,
  project: document.querySelector('#project')?.innerText.trim(),
  tags: [...document.querySelectorAll('button[aria-label^="Remove tag"]')].map((b) => b.getAttribute('aria-label')),
  deps: [...document.querySelectorAll('button[aria-label^="Remove QA"], button[aria-label*=" #"]')].map((b) => b.getAttribute('aria-label')),
}));
async function loadEdit() { await page.locator('#title').waitFor({ timeout: 60000 }); await page.waitForTimeout(4000); }
const openAdvanced = async () => { const t = page.locator('[data-collapsible-trigger]').filter({ hasText: /Advanced Settings/ }); if ((await t.getAttribute('aria-expanded')) !== 'true') await t.click(); await page.waitForTimeout(500); };
await loadEdit();
let s = await state();
console.log('edit form state:', JSON.stringify(s));
check(s.project === 'portal_desktop', 'project saved and shown on the edit form');
check(s.tags.length === 2, 'both tags shown');
await openAdvanced();
s = await state();
console.log('deps on edit form:', JSON.stringify(s.deps));
check(s.deps.some((d) => /QA verify B #690/.test(d)), 'Blocked by shows "QA verify B #690" after reload');
await vshot('QA-296-after-edit-form-saved-dependency-and-tags');
// project combobox shows the saved project; reopen and see it is checked
// remove one tag, save, then the last
const submit = () => page.locator('main').getByRole('button', { name: /^(save|update)( task| changes)?$/i }).first();
console.log('submit buttons:', JSON.stringify(await page.locator('main button').evaluateAll((bs) => bs.map((b) => b.innerText.trim()).filter((t) => /save|update|cancel/i.test(t)))));
await page.getByRole('button', { name: 'Remove tag qa-keep' }).click();
await submit().click();
await page.waitForTimeout(3000);
console.log('after save 1 ->', page.url());
await page.reload(); await page.waitForLoadState('load');
await page.locator('main').waitFor({ timeout: 60000 }); await page.waitForTimeout(3000);
console.log('detail tags text after removing qa-keep:', JSON.stringify((await page.locator('main').innerText()).match(/Tags\n([^\n]*\n?[^\n]*)/)?.[1]));
// now the last tag + the last dependency
await page.goto(new URL(`/tasks/${ID}/edit`, page.url()).href);
await loadEdit();
s = await state();
check(JSON.stringify(s.tags) === JSON.stringify(['Remove tag qa-tag']), 'one tag left (qa-tag) after first removal persisted');
await page.getByRole('button', { name: 'Remove tag qa-tag' }).click();
await openAdvanced();
await page.locator('button[aria-label^="Remove QA verify B"]').click();
s = await state();
console.log('before save (all removed):', JSON.stringify(s));
await vshot('QA-370-after-last-tag-and-last-dependency-removed-before-save');
await submit().click();
await page.waitForTimeout(3000);
console.log('after save 2 ->', page.url());
await page.reload(); await page.waitForLoadState('load');
await page.locator('main').waitFor({ timeout: 60000 }); await page.waitForTimeout(3500);
const txt = await page.locator('main').innerText();
check(!/qa-tag/.test(txt), 'last tag stays removed after full reload (detail view)');
await vshot('QA-370-after-last-tag-removed-persists-detail');
await page.goto(new URL(`/tasks/${ID}/edit`, page.url()).href);
await loadEdit(); await openAdvanced();
s = await state();
console.log('edit form after reload:', JSON.stringify(s));
check(s.tags.length === 0, 'edit form: no tags after reload');
check(s.deps.length === 0, 'edit form: no dependency chips after reload (QA-296 round 2)');
check(s.project === 'portal_desktop', 'project still portal_desktop (other fields unharmed)');
await vshot('QA-370-after-edit-form-empty-tags-and-deps-after-reload');
await app.done();
process.exitCode = bad ? 1 : 0;
console.log(bad ? `${bad} FAILED` : 'ALL PASS');
