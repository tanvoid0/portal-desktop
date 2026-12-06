// QA-317 verify: why is the injected DistroCheck tab not on the tab bar? Read-only look at the saved state and the tab bar.
import { open } from './app.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
const st = await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('portal-terminal-state') ?? 'null'); return s && { keys: Object.keys(s), active: s.activeTabId, tabs: s.tabs.map((t) => ({ id: t.id, title: t.title, shell: t.shell })) }; });
console.log(JSON.stringify(st));
console.log('tab labels:', JSON.stringify(await page.locator('[aria-label^="Tab: "]').evaluateAll((e) => e.map((x) => x.getAttribute('aria-label')))));
await app.done();
