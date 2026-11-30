// QA-128 verify: actions offered for the Expo fixture (project id from argv). Runs nothing.
import { open } from './app.mjs';
const id = process.argv[2] ?? '4';
const app = await open(`projects/${id}?tab=actions`);
const { page } = app;
await page.getByText('Install Dependencies').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(1500);
const t = await page.locator('main').innerText();
console.log(t.slice(t.indexOf('n8n') + 3).split(String.fromCharCode(10)).filter(Boolean).join(' | '));
await page.setViewportSize({ width: 1280, height: 1100 });
await page.waitForTimeout(500);
console.log(await app.shot('QA-128-after-expo-actions'));
await page.setViewportSize({ width: 1280, height: 800 });
await app.done();
