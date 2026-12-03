// QA helper: is the dev instance's webview responsive over CDP? Prints DOM size and how long a trivial evaluate took.
//   CDP_PORT=9223 node .claude/qa/scripts/redis-ping.mjs
import { chromium } from '@playwright/test';
const b = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.CDP_PORT ?? '9222'}`, { timeout: 20000 }).catch((e) => { console.log('connect failed:', String(e).slice(0, 120)); process.exit(1); });
const page = b.contexts()[0].pages()[0];
const t0 = Date.now();
const n = await Promise.race([page.evaluate(() => document.querySelectorAll('*').length), new Promise((r) => setTimeout(() => r('TIMEOUT 20s'), 20000))]);
console.log('url', page.url(), '| elements', n, '| evaluate took', Date.now() - t0, 'ms');
await b.close();
