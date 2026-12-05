// QA-270: the editor loaded a key with NO expiry; someone gives it one (EXPIRE, value unchanged); Save with the TTL box
// untouched sends a plain `SET k v XX` and silently removes that expiry (the version token does not cover the TTL).
//   CDP_PORT=9223 node .claude/qa/scripts/QA-270-redis-save-drops-expiry-added-elsewhere.mjs   (db6, key qa:r270:k)
import { openDb, selectDb, setEditing, shotOf } from './redis-ui.mjs';
import { pass, cli } from './dbx-verify.mjs';
const c6 = (...a) => cli('-n', '6', ...a);
c6('del', 'qa:r270:k'); c6('set', 'qa:r270:k', 'v1');
const app = await openDb({ width: 1280, height: 800 });
const { page } = app;
await selectDb(page, 'portal-qa-redis', 6); await page.getByRole('switch', { name: /Enable editing for db6/ }).click(); await page.waitForTimeout(800);
const pat = page.getByPlaceholder(/^Pattern/); await pat.fill('qa:r270:*'); await pat.press('Enter'); await page.waitForTimeout(900);
await page.locator('section button.font-mono', { hasText: 'qa:r270:k' }).first().click(); await page.waitForTimeout(800);
console.log('editor hint:', await page.locator('section p.text-xs').last().innerText(), '| placeholder:', await page.getByLabel('TTL in seconds').getAttribute('placeholder'));
console.log('elsewhere: EXPIRE qa:r270:k 300 ->', c6('expire', 'qa:r270:k', '300'), '(value unchanged)');
await page.locator('section textarea').first().fill('v2');
await page.getByRole('button', { name: 'Save', exact: true }).click(); await page.waitForTimeout(500);
console.log('confirm dialog:', (await page.locator('[role=alertdialog]').innerText()).replace(/\n+/g, ' | '));
console.log('shot', await shotOf(page, 'QA-270-before-save-with-hint-key-has-no-expiry-after-someone-set-one'));
await page.locator('[role=alertdialog]').getByRole('button', { name: 'Confirm' }).click(); await page.waitForTimeout(1300);
const ttl = Number(c6('ttl', 'qa:r270:k'));
console.log(`after Save: value=${c6('get', 'qa:r270:k')}, TTL=${ttl}s (300 s was set elsewhere)`);
console.log(pass(ttl > 0, 'an expiry added elsewhere survives a save made with the TTL box untouched'));
c6('del', 'qa:r270:k'); await app.done();
