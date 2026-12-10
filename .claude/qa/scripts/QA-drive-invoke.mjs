// Call one Tauri command from the current page without navigating: node QA-drive-invoke.mjs <cmd> [jsonArgs]
import './app.mjs';
const { chromium } = await import('@playwright/test');
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.CDP_PORT ?? '9223'}`, { timeout: 5000 });
const page = browser.contexts()[0].pages()[0];
const [cmd, args = '{}'] = process.argv.slice(2);
const r = await page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, JSON.parse(a)).then((v) => ({ ok: v }), (e) => ({ err: String(e) })), [cmd, args]);
console.log(JSON.stringify(r).slice(0, 1500));
await browser.close();
