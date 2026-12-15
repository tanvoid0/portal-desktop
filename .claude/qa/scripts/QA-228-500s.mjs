// Which calls answer 500 while the project page loads (browser mode on the dev daemon)?
import { open } from './app.mjs';
import { chromium } from '@playwright/test';
const app = await open('projects', { width: 1280, height: 800 });
const { page } = app;
const bad = [];
page.on('response', async (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url()} ${(await r.text().catch(() => '')).slice(0, 160)}`); });
await page.goto('http://localhost:1420/projects/39'); await page.waitForTimeout(4000);
await page.getByRole('tab', { name: 'Backup' }).click(); await page.waitForTimeout(1500);
await page.getByRole('tab', { name: 'Terminal' }).click(); await page.waitForTimeout(1500);
await page.getByRole('tab', { name: 'Env' }).click(); await page.waitForTimeout(1500);
console.log([...new Set(bad)].join('\n') || 'no 4xx/5xx');
await app.done();
