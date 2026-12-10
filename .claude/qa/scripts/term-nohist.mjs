// Helpers for Terminal repros that must not write the owner's shell history (bash ~/.bash_history).
// Dev instance 2 over CDP 9223; see term-helpers.mjs.
export const toBlocksView = async (page) => { await page.locator('[title^="Blocks view"]:visible').first().click(); await page.waitForTimeout(1000); };
export const toTerminalView = async (page) => {
  await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click();
  await page.waitForTimeout(2000);
  await page.locator('.xterm:visible').first().click();
  await page.waitForTimeout(500);
};
/** In a fresh Git Bash tab: unset HISTFILE (typed in the Terminal view), then back to the blocks view. */
export async function unsetHistfile(page, backToBlocks = true) {
  await toTerminalView(page);
  await page.keyboard.type('unset HISTFILE; clear', { delay: 10 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1500);
  if (backToBlocks) await toBlocksView(page);
}
/** Record every toast that appears (the app's own toast container, role=alert; error toasts stay until closed), so a short-lived one is not missed. Read with toastLog(). */
export async function watchToasts(page) {
  await page.evaluate(() => {
    window.__qaToasts = [];
    const seen = new WeakSet();
    const scan = () => document.querySelectorAll('[aria-label="Notifications"] [role="alert"]').forEach((el) => {
      if (seen.has(el)) return;
      const text = el.innerText.replace(/\s+/g, ' ').trim();
      if (!text) return; // not filled in yet; the next mutation scans again
      seen.add(el);
      window.__qaToasts.push({ t: Date.now(), text });
    });
    window.__qaToastObserver?.disconnect();
    window.__qaToastObserver = new MutationObserver(scan);
    window.__qaToastObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
    scan();
  });
}
export const toastLog = (page) => page.evaluate(() => window.__qaToasts ?? []);
/** Close every toast still showing (error toasts do not time out). */
export async function dismissToasts(page) {
  for (let i = 0; i < 10; i++) {
    const b = page.locator('[aria-label="Notifications"] [aria-label="Close notification"]').first();
    if (!(await b.count())) break;
    await b.click({ force: true }).catch(() => {});
    await page.waitForTimeout(450);
  }
}
