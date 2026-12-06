// QA-317 live check of the Rust `wsl.exe -d <name>` pass-through (non-default distro) and of a bad name.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-317-wsl-distro.mjs   (instance 2, exe built from the fix branch's Rust, vite from the same tree). Adds tabs to the saved terminal state, so run it on a throwaway instance only.
import { open, tabsOf } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('portal-terminal-state')); s.tabs = s.tabs.filter((t) => !String(t.id).startsWith('qa317-')); s.activeTabId = s.tabs[0]?.id ?? null; localStorage.setItem('portal-terminal-state', JSON.stringify(s)); });

async function addTab(title, shell) {
  const id = `qa317-${title}-${Date.now()}`;
  await page.evaluate(([id, title, shell]) => {
    const s = JSON.parse(localStorage.getItem('portal-terminal-state'));
    const base = s.tabs[0] ?? {};
    s.tabs.push({ ...base, id, title, shell, type: 'terminal', status: 'inactive', processId: undefined, savedOutput: undefined, icon: undefined, createdAt: new Date().toISOString() });
    s.activeTabId = id;
    localStorage.setItem('portal-terminal-state', JSON.stringify(s));
  }, [id, title, shell]);
  await page.reload(); await page.waitForLoadState('load'); await page.waitForTimeout(5000);
  return id;
}
const read = async () => (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '')).split('\n').filter((l) => l.trim());

// 1. a non-default distribution
const title = 'DistroCheck';
await addTab(title, 'wsl.exe -d docker-desktop');
await page.locator(`[aria-label="Tab: ${title}"]`).click(); await page.waitForTimeout(2500);
await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click(); await page.waitForTimeout(1500);
await page.locator('.xterm:visible').first().click();
for (let i = 0; i < 40; i++) { const last = (await read()).at(-1) ?? ''; if (/[$>#]\s*$/.test(last)) break; await page.waitForTimeout(500); }
await page.keyboard.type('echo distro=$WSL_DISTRO_NAME', { delay: 12 }); await page.keyboard.press('Enter');
for (let i = 0; i < 16; i++) { await page.waitForTimeout(500); if (/^distro=\S+$/m.test((await read()).join('\n'))) break; }
const screen = await read();
const ok = /^distro=docker-desktop$/m.test(screen.join('\n'));
console.log(`wsl.exe -d docker-desktop: screen ${JSON.stringify(screen.slice(-4))} -> ${ok ? 'OK (non-default distro started)' : 'WRONG'}`);
console.log('shot', await app.shot('QA-317-wsl-d-docker-desktop'));

// 2. a bad name must fail loudly, not fall back to the default distribution
const bad = 'BadDistro';
await addTab(bad, 'wsl.exe -d Ubuntu;calc');
await page.locator(`[aria-label="Tab: ${bad}"]`).click(); await page.waitForTimeout(4000);
const body = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
const shown = body.match(/[^.]{0,80}(not a valid WSL distribution name)[^.]{0,40}/i)?.[0];
const screen2 = await read();
console.log(`bad name: error on screen=${!!shown} ${shown ? JSON.stringify(shown) : ''}; terminal shows ${JSON.stringify(screen2.slice(-3))}`);
console.log('shot', await app.shot('QA-317-wsl-d-bad-name'));

// 3. a tab saved before the fix with the old bare profile name: it must say it cannot start, not stay blank
const legacy = 'LegacyUbuntu';
await addTab(legacy, 'Ubuntu');
await page.locator('[aria-label="Tab: ' + legacy + '"]').click(); await page.waitForTimeout(4000);
const s3 = (await read()).join(' | ');
console.log('legacy Ubuntu tab: terminal shows ' + JSON.stringify(s3.slice(0, 300)) + ' -> ' + (/Could not start the shell/.test(s3) ? 'OK (says why)' : 'BLANK'));
console.log('shot', await app.shot('QA-317-legacy-ubuntu-tab-says-why'));
await app.done();
