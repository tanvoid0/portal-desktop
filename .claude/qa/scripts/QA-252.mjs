// QA-252: a source whose connection fails shows its error in the sidebar with no Retry (and, for
// "Vault is locked", no Unlock) action; the only way to try again is reloading the page.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-252.mjs            -> unreachable host
//   CDP_PORT=9223 node .claude/qa/scripts/QA-252.mjs --lock      -> also locks the vault (restart the
//                                                                  dev instance afterwards to unlock it)
import { open } from './app.mjs';
import { ensureQaCredential } from './mongo-fixture.mjs';

await ensureQaCredential('QA mongo unreachable', { host: '127.0.0.1', port: 27999, engine: 'mongodb', username: '' }, 'x');
const app = await open('database');
const p = app.page;
const aside = p.locator('aside');
const lock = process.argv.includes('--lock');
if (lock) {
  await p.evaluate(() => window.__TAURI_INTERNALS__.invoke('vault_lock'));
  await p.reload();
  await p.waitForTimeout(3000);
  for (let i = 0; i < 4; i++) {
    const notNow = p.getByRole('button', { name: 'Not now' });
    if (await notNow.count()) { await notNow.first().click(); await p.waitForTimeout(800); }
  }
}
const node = aside.locator('div.space-y-1', { hasText: 'QA mongo unreachable' }).last();
// unreachable host: the driver waits ~15s for server selection before failing
for (let i = 0; i < 45 && /Loading\.\.\./.test(await node.innerText()); i++) await p.waitForTimeout(1000);
const text = (await node.innerText()).replace(/\n+/g, ' | ');
const actions = await node.getByRole('button', { name: /retry|unlock|reconnect|refresh/i }).count();
console.log('source node text:', text.slice(0, 220));
console.log('Retry/Unlock/Reconnect buttons on the failed source:', actions);
await node.scrollIntoViewIfNeeded();
console.log(await app.shot(lock ? 'QA-252-before-vault-locked-no-unlock-action' : 'QA-252-before-failed-source-no-retry'));
console.log(actions === 0 ? 'BUG: failed source offers no way to retry' : 'ok');
await app.done();
