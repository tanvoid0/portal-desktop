// QA-317: a profile in the New-tab dropdown must open the shell it names, not Windows PowerShell; profiles Portal cannot start are not offered.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-317.mjs   (dev instance 2, vite from the tree under test).
// Per profile: open a tab, switch to the plain Terminal view, ask the shell what it is, read the screen, close the tab.
// Also lists the dropdown: "Azure Cloud Shell" and the "Developer ... for VS" profiles used to open PowerShell silently.
import { open, newTab, closeTab } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);

const options = async () => {
  await page.getByRole('combobox').first().click();
  const names = await page.getByRole('option').allInnerTexts();
  await page.keyboard.press('Escape');
  return names.map((n) => n.trim());
};
const offered = await options();
console.log('dropdown:', JSON.stringify(offered));
let bad = 0;
for (const name of offered) {
  if (/azure cloud shell|developer .* for vs/i.test(name)) { bad++; console.log(`BUG: "${name}" is offered but Portal cannot start it`); }
}

// profile -> [what to type, what the screen must show, what must NOT show]
const checks = [
  ['Command Prompt', 'ver', /Microsoft Windows \[Version/, /\bPS [A-Z]:./],
  ['WSL', 'uname -s', /^Linux$/m, /\bPS [A-Z]:./],
  ['Ubuntu', 'echo distro=$WSL_DISTRO_NAME', /^distro=Ubuntu$/m, /\bPS [A-Z]:./],
];
for (const [profile, cmd, want, notWant] of checks) {
  if (!offered.includes(profile)) { bad++; console.log(`BUG: profile "${profile}" is not offered`); continue; }
  const tab = await newTab(page, profile);
  await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click(); await page.waitForTimeout(1200);
  await page.locator('.xterm:visible').first().click();
  const read = async () => (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '')).split('\n').filter((l) => l.trim());
  // A first WSL start prints a login message before the prompt: wait for a prompt line (`...$ `, `...> `) before typing.
  for (let i = 0; i < 40; i++) { const last = (await read()).at(-1) ?? ''; if (/[$>#]\s*$/.test(last)) break; await page.waitForTimeout(500); }
  await page.keyboard.type(cmd, { delay: 12 }); await page.keyboard.press('Enter');
  for (let i = 0; i < 16; i++) { await page.waitForTimeout(500); if (want.test((await read()).join('\n'))) break; }
  const screen = await read();
  const text = screen.join('\n');
  const ok = want.test(text) && !notWant.test(text);
  if (!ok) bad++;
  console.log(`${profile}: tab.shell=${tab.shell}; typed "${cmd}"; screen: ${JSON.stringify(screen.slice(-4))} -> ${ok ? 'OK' : 'WRONG SHELL'}`);
  if (profile === 'WSL') console.log('shot', await app.shot('QA-317-after-wsl-profile-opens-wsl'));
  await closeTab(page, tab);
}
console.log(bad ? `BUG: ${bad} problem(s)` : 'OK');
await app.done();
