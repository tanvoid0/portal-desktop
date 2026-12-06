// QA-300 verify edges: keyboard activation, failure toast, dark-theme contrast. The opener IPC is intercepted so no browser tab is opened.
//   CDP_PORT=9223 QA_RUN_ID=<uuid> node .claude/qa/scripts/QA-300-verify-edges.mjs
import { open } from './app.mjs';
const app = await open(`pipeline-runs/${process.env.QA_RUN_ID}`);
const { page } = app;
let bad = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) bad++; };
const pre = page.locator('pre').filter({ hasText: 'QA300 booting' }).first();
await pre.waitFor({ timeout: 20000 });
await page.evaluate(() => {
  window.__mode = 'ok'; window.__calls = [];
  const f = window.fetch;
  window.fetch = function (...a) {
    const u = String(a[0]?.url ?? a[0]);
    if (/opener/i.test(u)) { window.__calls.push(String(a[1]?.body)); return Promise.resolve(new Response(window.__mode === 'ok' ? 'null' : '"QA forced opener failure"', { status: 200, headers: { 'Content-Type': 'application/json', 'Tauri-Response': window.__mode === 'ok' ? 'ok' : 'error' } })); }
    return f.apply(this, a);
  };
});
const link = pre.locator('a').first();
await page.getByRole('button', { name: 'Output', exact: true }).focus();
await page.keyboard.press('Tab');
const focused = await page.evaluate(() => ({ tag: document.activeElement.tagName, text: document.activeElement.textContent.trim().slice(0, 60), outline: getComputedStyle(document.activeElement).outlineStyle + ' ' + getComputedStyle(document.activeElement).outlineWidth, shadow: getComputedStyle(document.activeElement).boxShadow.slice(0, 60) }));
console.log('Tab from Output button lands on:', JSON.stringify(focused));
if (focused.tag !== 'A') await link.focus();
console.log('shot', await app.shot('QA-300-after-link-keyboard-focus'));
await page.keyboard.press('Enter');
await page.waitForTimeout(1200);
const calls = await page.evaluate(() => window.__calls);
check(calls.length === 1 && /localhost:5187/.test(calls[0]), `Enter on the focused link calls the opener (${JSON.stringify(calls)})`);
check(page.url().includes('/pipeline-runs/'), 'Enter does not navigate Portal away');
await page.evaluate(() => (window.__mode = 'fail'));
await link.click();
await page.waitForTimeout(1500);
const toasts = await page.getByText('QA forced opener failure').allInnerTexts();
console.log('toasts on forced failure:', JSON.stringify(toasts));
check(toasts.length > 0, 'a failed open shows a toast');
console.log('shot', await app.shot('QA-300-after-open-failure-toast'));
const contrast = () => pre.evaluate((el) => {
  const c = document.createElement('canvas').getContext('2d');
  const rgb = (v) => { c.clearRect(0, 0, 1, 1); c.fillStyle = '#000'; c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; };
  const lum = ([r, g, b]) => [r, g, b].map((x) => x / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i], 0);
  let e = el, bg = [0, 0, 0, 0]; while (e && rgb(getComputedStyle(e).backgroundColor)[3] < 200) e = e.parentElement; bg = rgb(getComputedStyle(e ?? document.body).backgroundColor);
  const fg = rgb(getComputedStyle(el.querySelector('a')).color);
  const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  return { fg: fg.slice(0, 3), bg: bg.slice(0, 3), ratio: Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100 };
});
console.log('light contrast:', JSON.stringify(await contrast()));
const wasDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
await page.evaluate(() => document.documentElement.classList.add('dark'));
await page.waitForTimeout(800);
console.log('dark contrast:', JSON.stringify(await contrast()));
console.log('shot', await app.shot('QA-300-after-run-details-dark'));
if (!wasDark) await page.evaluate(() => document.documentElement.classList.remove('dark'));
await app.done();
process.exitCode = bad ? 1 : 0;
console.log(bad ? `${bad} FAILED` : 'ALL PASS');
