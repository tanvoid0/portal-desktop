// Shared helpers for the Terminal repros (QA-304/308/309/310). Drives a dev instance 2 over CDP 9223 + rpc 18422; never the release daemon.
import { open } from './app.mjs';
export const PORT = process.env.PORTAL_RPC_PORT ?? '18422';
if (PORT === '18420') throw new Error('never the release daemon');
export const rpc = async (c, b = {}) => { const r = await fetch(`http://127.0.0.1:${PORT}/rpc/${c}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); const t = await r.text(); try { return JSON.parse(t || 'null'); } catch { return t; } };
export { open };
export const tabsOf = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('portal-terminal-state')).tabs.map((t) => ({ id: t.id, title: t.title, shell: t.shell })));
export const input = (page) => page.locator('input[placeholder^="Enter command"]:visible').first();
export async function run(page, cmd, wait = 1500) { await input(page).fill(cmd); await page.keyboard.press('Enter'); await page.waitForTimeout(wait); }
export const panelOpen = async (page) => (await page.locator('.command-history:visible').count()) > 0;
export async function ensurePanel(page, want = true) {
  if ((await panelOpen(page)) !== want) { await page.getByRole('button', { name: 'History' }).or(page.getByRole('tab', { name: 'History' })).first().click(); await page.waitForTimeout(700); }
}
export const rows = (page) => page.locator('.command-history:visible button:has(code)').evaluateAll((bs) => bs.map((b) => ({ cmd: b.querySelector('code')?.textContent?.trim(), text: b.innerText.replace(/\s+/g, ' ').trim() })));
export const crashed = async (page) => /Something went wrong/.test(await page.locator('body').innerText());
export async function reload(page, wait = 3500) { await page.reload(); await page.waitForLoadState('load'); await page.waitForTimeout(wait); }
export const count = (list, cmd) => list.filter((r) => r.cmd === cmd).length;
export async function newTab(page, shellName) {
  const before = await tabsOf(page);
  if (shellName) { await page.getByRole('combobox').first().click(); await page.getByRole('option', { name: shellName, exact: true }).click(); await page.waitForTimeout(500); }
  await page.getByRole('button', { name: 'New tab' }).click();
  await page.waitForTimeout(6000);
  const tab = (await tabsOf(page)).find((t) => !before.some((b) => b.id === t.id));
  await page.locator(`[aria-label="Tab: ${tab.title}"]`).click();
  await page.waitForTimeout(2500);
  return tab;
}
export const closeTab = async (page, tab) => { await page.locator(`[aria-label="Tab: ${tab.title}"]`).getByRole('button', { name: 'Close tab' }).click(); await page.waitForTimeout(3000); };
