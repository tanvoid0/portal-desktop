// QA-265: after a Redis write fails because the key changed or vanished, the panel stays as it was (expired key still shows
// its TTL, editor still live), the toast says "reload" with no reload control, and a created key is not selected.
//
//   CDP_PORT=9223 node .claude/qa/scripts/QA-265.mjs      (QA container, logical db 9, keys qa:r265:*)
import { openDb, selectDb, shotOf, setEditing } from './redis-ui.mjs';
import { cli } from './redis-fixture.mjs';

const c9 = (...a) => cli('-n', '9', ...a);
c9('set', 'qa:r265:px', 'v', 'PX', '12000');
const app = await openDb({ width: 1280, height: 800 });
const { page } = app;
await setEditing(page, 'portal-qa-redis', true);
await selectDb(page, 'portal-qa-redis', 9);
await page.waitForSelector('section button.font-mono');
const right = page.locator('section .min-w-0.space-y-2').first();
const dlg = page.locator('[role=alertdialog]');
const toasts = async () => (await page.locator('[role=alert]').allInnerTexts()).map((t) => t.replace(/\n+/g, ' / '));
await page.locator('section button.font-mono', { hasText: 'qa:r265:px' }).first().click();
await page.waitForTimeout(600);
console.log('opened qa:r265:px, panel:', (await right.innerText()).replace(/\n+/g, ' | ').slice(0, 70));
await page.waitForTimeout(13000); // key expires on the server
console.log('13 s later the key is gone on the server (EXISTS =', c9('exists', 'qa:r265:px') + '); panel still says:', (await right.innerText()).replace(/\n+/g, ' | ').slice(0, 70));
await page.locator('section textarea').first().fill('edit after expiry');
await page.getByRole('button', { name: 'Save' }).click(); await page.waitForTimeout(500);
await dlg.getByRole('button', { name: 'Confirm' }).click(); await page.waitForTimeout(1200);
console.log('toast after Save:', JSON.stringify((await toasts()).pop()));
console.log('panel after the failed Save still shows the dead key, editor live:', (await right.innerText()).replace(/\n+/g, ' | ').slice(0, 70));
console.log('row for the dead key still in the list:', await page.locator('section button.font-mono', { hasText: 'qa:r265:px' }).count() === 1);
console.log('reload/refresh controls anywhere in the pane:', await page.locator('section button', { hasText: /refresh|reload/i }).count());
console.log('shot', await shotOf(page, 'QA-265-before-dead-key-still-shown-after-failed-save-says-reload'));

// create flow: is the new key selected afterwards?
await page.getByRole('button', { name: 'New key' }).click();
await page.getByPlaceholder('Key').fill('qa:r265:created');
await page.getByPlaceholder('Value').fill('hello');
await page.getByRole('button', { name: 'Create' }).click(); await page.waitForTimeout(500);
await dlg.getByRole('button', { name: 'Confirm' }).click(); await page.waitForTimeout(1500);
console.log('after Create the right panel says:', JSON.stringify((await right.innerText()).replace(/\n+/g, ' | ').slice(0, 40)), '(the new key is in the list but not open)');
c9('del', 'qa:r265:created');
await app.done();
