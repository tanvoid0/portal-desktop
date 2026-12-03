// QA helper: drop a heavy DOM (e.g. after thousands of key rows) by navigating the dev instance's webview to the app root.
//   CDP_PORT=9223 node .claude/qa/scripts/redis-reset-page.mjs
import { chromium } from '@playwright/test';
const b = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.CDP_PORT ?? '9222'}`, { timeout: 30000 });
const page = b.contexts()[0].pages()[0];
await page.goto(new URL('/', page.url()).href, { timeout: 60000 });
await page.waitForLoadState('load');
console.log('reset to', page.url());
await b.close();
