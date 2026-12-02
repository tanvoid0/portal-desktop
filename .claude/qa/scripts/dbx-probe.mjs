import './app.mjs'; // applies the shared_worker CDP patch
import { chromium } from '@playwright/test';
// Point instance 2's webview back at the vite dev server (after vite was restarted).
const b = await chromium.connectOverCDP('http://127.0.0.1:9223', { timeout: 20000 });
const p = b.contexts()[0].pages()[0];
await p.goto('http://localhost:1420/database', { waitUntil: 'load', timeout: 60000 });
await p.waitForTimeout(3000);
console.log(p.url(), (await p.locator('body').innerText()).slice(0, 80).replace(/\n/g, ' | '));
await b.close();
