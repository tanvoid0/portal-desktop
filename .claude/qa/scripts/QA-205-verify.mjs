// QA-205 verify: per-tab header action on /projects/sync. Read-only: never presses Sync all, Apply all ready,
// Open all in Coder or Copy / update selected. Throwaway instance 2 only.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-205-verify.mjs
import { open } from './app.mjs';
const app = await open('projects/sync');
const { page } = app;
await page.waitForTimeout(3000);
let bad = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) bad++; };

async function header() {
  return page.evaluate(() => {
    const h1 = [...document.querySelectorAll('h1')].find((h) => h.textContent.trim() === 'Sync projects');
    const root = h1?.parentElement?.parentElement;
    return {
      desc: root?.querySelector('p')?.textContent?.trim() ?? null,
      buttons: [...(root?.querySelectorAll('button') ?? [])].map((b) => ({ text: b.innerText.replace(/\s+/g, ' ').trim(), disabled: b.disabled })),
    };
  });
}
const tab = async (name) => { await page.getByRole('tab', { name }).click(); await page.waitForTimeout(1200); };
const pageWideSyncAll = () => page.getByRole('button', { name: /^Sync all/ }).count();
const GIT_DESC = 'Back up env files, then pull and push every repo';

// Projects tab
await tab('Projects');
let h = await header();
console.log('Projects tab header:', JSON.stringify(h));
check(h.desc === GIT_DESC, 'Projects tab: git subtitle shown');
check(h.buttons.some((b) => b.text === 'Sync all'), 'Projects tab: Sync all button in the header');
check(!h.buttons.some((b) => /Copy \/ update/.test(b.text)), 'Projects tab: no drive copy button');
console.log('shot', await app.shot('QA-205-after-projects-tab-header'));

// External drive tab
await tab('External drive');
await page.waitForTimeout(2500);
h = await header();
console.log('External drive tab header:', JSON.stringify(h));
check(h.desc !== GIT_DESC && !/pull and push/i.test(h.desc ?? ''), `External drive tab: no git subtitle (got "${h.desc}")`);
check(!h.buttons.some((b) => /Sync all/.test(b.text)), 'External drive tab: no Sync all in the header');
check((await pageWideSyncAll()) === 0, 'External drive tab: no Sync all button anywhere on the page');
const copy = h.buttons.find((b) => /^Copy \/ update selected \(\d+\)$/.test(b.text));
check(!!copy, 'External drive tab: Copy / update selected (N) in the header');
check(copy?.disabled === true, `External drive tab: Copy / update selected disabled with nothing ticked (text "${copy?.text}")`);
check(h.buttons.length === 1, `External drive tab: exactly one header button (got ${h.buttons.length})`);
console.log('shot', await app.shot('QA-205-after-drive-tab-header'));

// Environments tab
await tab('Environments');
h = await header();
console.log('Environments tab header:', JSON.stringify(h));
check(h.desc && h.desc !== GIT_DESC, `Environments tab: own description (got "${h.desc}")`);
check(h.buttons.length === 0, `Environments tab: no header button (got ${JSON.stringify(h.buttons)})`);
console.log('shot', await app.shot('QA-205-after-environments-tab-header'));

// Switch around: no stale or missing button
for (const [name, expectSync, expectCopy] of [
  ['External drive', false, true],
  ['Projects', true, false],
  ['External drive', false, true],
  ['Environments', false, false],
  ['Projects', true, false],
  ['Environments', false, false],
  ['Projects', true, false],
]) {
  await tab(name);
  h = await header();
  const hasSync = h.buttons.some((b) => b.text === 'Sync all');
  const hasCopy = h.buttons.some((b) => /^Copy \/ update selected/.test(b.text));
  check(hasSync === expectSync && hasCopy === expectCopy, `switch to ${name}: Sync all=${hasSync} (want ${expectSync}), Copy=${hasCopy} (want ${expectCopy}); buttons ${JSON.stringify(h.buttons.map((b) => b.text))}`);
}
await app.done();
process.exitCode = bad ? 1 : 0;
console.log(bad ? `${bad} check(s) FAILED` : 'ALL PASS');
