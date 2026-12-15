// QA-231 edges: a run whose cwd is a sub-folder of a live project is NOT marked removed; the badge's tooltip text.
import { open } from './app.mjs';
const app = await open('pipeline-runs');
const { page } = app;
await page.getByText("console.log('in sub')").first().waitFor({ timeout: 30000 });
await page.waitForTimeout(1000);
const sub = page.locator('main').getByText("console.log('in sub')").first().locator('xpath=ancestor::*[self::button or self::li or @role="button"][1]');
console.log('in-sub row:', (await sub.innerText()).replace(/\s+/g, ' '));
const b = page.getByText('removed', { exact: true }).first();
console.log('badge title attr:', await b.getAttribute('title'), '| aria-label:', await b.getAttribute('aria-label'), '| parent title:', await b.evaluate((e) => e.parentElement?.getAttribute('title')));
console.log('shot', await app.shot('QA-231-after-module-run-not-marked-removed'));
await app.done();
