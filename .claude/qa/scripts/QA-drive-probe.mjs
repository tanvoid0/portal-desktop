// Probe: what instance 2 shows right now (read only).
import { open } from './app.mjs';
const app = await open('projects');
const { page } = app;
const all = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('get_all_projects'));
console.log('url', page.url(), 'projects', all.length, 'QA*', all.filter((p) => /^QA/i.test(p.name)).map((p) => p.name).join(' | '));
console.log('dark?', await page.evaluate(() => document.documentElement.classList.contains('dark')), 'viewport', JSON.stringify(page.viewportSize()), await page.evaluate(() => [innerWidth, innerHeight]));
await app.done();
