// QA-277: accessible names of the unlabelled-looking buttons on /settings/learning (header icons, row star).
import { open } from './app.mjs';
const app = await open('settings/learning');
const { page } = app;
await page.waitForTimeout(3000);
const info = await page.evaluate(() => [...document.querySelectorAll('main button, header button, button')].filter((b) => !b.innerText.trim() && b.offsetParent).slice(0, 14).map((b) => ({ aria: b.getAttribute('aria-label'), title: b.getAttribute('title'), cls: (b.className || '').toString().slice(0, 40), y: Math.round(b.getBoundingClientRect().y) })));
console.log(JSON.stringify(info, null, 1));
await app.done();
