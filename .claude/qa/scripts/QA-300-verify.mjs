// QA-300 verify (live phase): run the fixture's dev script, open Run details, check the localhost link.
// Throwaway instance 2 only. Fixture project id from QA_FIXTURE_ID (default 276). Never touches another project.
//   CDP_PORT=9223 QA_FIXTURE_ID=276 node .claude/qa/scripts/QA-300-verify.mjs
import { open } from './app.mjs';
const ID = process.env.QA_FIXTURE_ID ?? '276';
const app = await open(`projects/${ID}`);
const { page } = app;
let bad = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) bad++; };
await page.getByRole('button', { name: 'Run', exact: true }).first().waitFor({ timeout: 30000 });
await page.waitForTimeout(1500);
// spy: record every IPC/fetch call that mentions the opener plugin; pass everything through
await page.evaluate(() => {
  window.__qaOpener = [];
  const f = window.fetch;
  window.fetch = function (...a) { const u = String(a[0]?.url ?? a[0]); if (/opener/i.test(u)) window.__qaOpener.push({ url: u, body: typeof a[1]?.body === 'string' ? a[1].body : '' , hdr: JSON.stringify(a[1]?.headers ?? {}).slice(0, 300) }); return f.apply(this, a); };
  window.__qaOpen = [];
  const wo = window.open; window.open = function (...a) { window.__qaOpen.push(String(a[0])); return wo.apply(this, a); };
});
await page.getByRole('button', { name: 'Run', exact: true }).first().click();
await page.waitForTimeout(3500);
await page.getByRole('button', { name: 'View output' }).first().click();
await page.waitForTimeout(3500);
const pre = page.locator('pre').filter({ hasText: 'QA300 booting' }).first();
await pre.waitFor({ timeout: 15000 });
const scan = () => pre.evaluate((el) => ({
  links: [...el.querySelectorAll('a')].map((a) => ({ text: a.textContent, href: a.getAttribute('href'), target: a.getAttribute('target'), rel: a.getAttribute('rel'), cls: a.className })),
  html: el.innerHTML.length,
  text: el.textContent,
  imgs: el.querySelectorAll('img').length,
}));
let s = await scan();
console.log('links (live):', JSON.stringify(s.links));
check(s.links.length >= 1 && s.links.every((l) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(l.href ?? '')), 'every link is loopback http');
check(s.links.some((l) => l.text === 'http://localhost:5187'), 'ready-on URL is a link');
check(!s.links.some((l) => /example\.com/.test(l.href ?? l.text)), 'https://example.com/x is NOT a link');
check(!s.links.some((l) => /evil/.test(l.href ?? l.text)), 'localhost.evil.test is NOT a link');
check(!s.links.some((l) => /192\.168/.test(l.href ?? l.text)), 'LAN address is NOT a link (documented: not linkified)');
check(!s.links.some((l) => /user@/.test(l.href ?? l.text)), 'credentialed URL is NOT a link');
check(s.imgs === 0 && /<img src=x onerror=alert\(1\)>/.test(s.text), 'markup stays literal text, no <img> element');
check(/https:\/\/example\.com\/x/.test(s.text) && /localhost\.evil\.test/.test(s.text), 'plain-text URLs still present in the output');
console.log('shot', await app.shot('QA-300-after-run-details-live-link'));
// click the link
const link = pre.locator('a').first();
const urlBefore = page.url();
await link.click();
await page.waitForTimeout(2500);
const calls = await page.evaluate(() => ({ opener: window.__qaOpener, open: window.__qaOpen }));
console.log('opener calls:', JSON.stringify(calls));
check(page.url() === urlBefore, `Portal stays on the same page (${page.url()})`);
check(calls.opener.length > 0 || calls.open.length > 0, 'an opener call was made on click');
const toasts = await page.locator('[data-sonner-toast]').allInnerTexts();
console.log('toasts after click:', JSON.stringify(toasts));
console.log('pre still there:', await pre.count());
console.log('shot', await app.shot('QA-300-after-run-details-after-click'));
await app.done();
process.exitCode = bad ? 1 : 0;
console.log(bad ? `${bad} FAILED` : 'ALL PASS (live phase)');
