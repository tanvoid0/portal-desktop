// QA-219 / QA-234: print + shoot the projects list, optionally widen to grid view. Args: <shotName> [width height]
import { open } from './app.mjs';
const [shot, w = '1280', h = '800'] = process.argv.slice(2);
const app = await open('projects', { width: Number(w), height: Number(h) });
const { page } = app;
await page.waitForTimeout(3500);
console.log((await page.locator('main').innerText()).replace(/\n+/g, ' | ').slice(0, 1800));
if (shot) console.log('shot', await app.shot(shot));
await app.done();
