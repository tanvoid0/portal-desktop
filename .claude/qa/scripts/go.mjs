// Generic driver: node go.mjs <route> <shotname> [clickText...]
// Opens route on instance 2 (CDP_PORT=9223), optionally clicks buttons by name, prints main text, screenshots.
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';
const [route, name, ...clicks] = process.argv.slice(2);
const app = await open(route);
const { page } = app;
await page.waitForTimeout(Number(process.env.WAIT ?? 5000));
for (const c of clicks) {
  await page.getByRole('button', { name: c }).or(page.getByRole('tab', { name: c })).first().click();
  await page.waitForTimeout(800);
}
console.log((await page.locator('main').innerText()).replace(/\n+/g, ' | ').slice(0, 3000));
if (name) console.log('shot', await app.shot(name));
await app.done();
