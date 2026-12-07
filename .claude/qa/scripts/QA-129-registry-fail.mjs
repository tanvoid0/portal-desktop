// QA-129 round 3 follow-up: a failed package-manager registry read says so once, keeps "Runs with",
// and the next load (client-side, no reload) reads it again.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-129-registry-fail.mjs
import { open } from './app.mjs';

const app = await open('');
const { page } = app;
const all = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('get_all_projects'));
const pnpm = all.find((p) => p.name === 'QA pnpm');
await page.addInitScript(() => {
  window.__qaFail = true;
  window.__qaHits = [];
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const cmd = decodeURIComponent(String(input?.url ?? input).split('ipc.localhost/')[1] ?? '');
    if (window.__qaFail && /^get_(all|suggested)_package_managers/.test(cmd)) {
      window.__qaHits.push(cmd);
      return new Response(JSON.stringify('QA forced registry failure'), {
        headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'error' },
      });
    }
    return real(input, init);
  };
});
const state = async (label) => {
  const select = (await page.locator('#actions-package-manager').count())
    ? (await page.locator('#actions-package-manager').innerText()).trim()
    : '(no select)';
  const toasts = await page.getByText('Could not read the tech stack lists').filter({ visible: true }).count();
  const cmds = [...new Set([...(await page.locator('main').innerText()).matchAll(/^(?:pnpm|npm) [^\n]{0,30}$/gm)].map((m) => m[0]))];
  console.log(`[${label}] select=${select} commands=${JSON.stringify(cmds)} error toasts on screen=${toasts}`);
};
await page.goto(new URL(`/projects/${pnpm.id}?tab=actions`, page.url()).href);
await page.waitForTimeout(6000);
console.log('forced failures:', JSON.stringify(await page.evaluate(() => window.__qaHits)));
await state('read failed');
await app.shot('QA-129-after-registry-read-failed');
await page.evaluate(() => (window.__qaFail = false));
// Client-side navigation (SvelteKit handles anchor clicks): another project and back, no page load.
const go = async (path) => {
  await page.evaluate((path) => {
    const a = Object.assign(document.createElement('a'), { href: path });
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, path);
  await page.waitForTimeout(3000);
};
const bare = all.find((p) => p.name === 'QA bare');
await go(`/projects/${bare.id}?tab=actions`);
await go(`/projects/${pnpm.id}?tab=actions`);
console.log('same document (no reload):', await page.evaluate(() => window.__qaFail === false));
await state('next load');
await page.goto(new URL('/', page.url()).href);
await app.done();
