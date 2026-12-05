// QA-307/308 second pass, case A: which bash does each profile open? Git Bash -> Git's (MSYSTEM=MINGW64), WSL / Ubuntu -> Linux bash with the user's own ~/.bashrc.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-307-308-pass2-which-bash-and-wsl.mjs [Git Bash|WSL|Ubuntu ...]   (dev instance 2; each tab is closed again)
import { open, newTab, closeTab } from './term-helpers.mjs';
const profiles = process.argv.slice(2).length ? process.argv.slice(2) : ['Git Bash', 'WSL', 'Ubuntu'];
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
const screen = async () => (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '')).split('\n').filter((l) => l.trim());
const slug = (s) => s.toLowerCase().replace(/\W+/g, '');
for (const p of profiles) {
  const tab = await newTab(page, p);
  console.log(`\n=== ${p}: tab ${JSON.stringify(tab)}`);
  await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click(); await page.waitForTimeout(1500);
  await page.locator('.xterm:visible').first().click(); await page.waitForTimeout(500);
  console.log('--- first screen ---\n' + (await screen()).slice(-6).join('\n'));
  const cmds = p === 'Git Bash'
    ? ['echo "MS=$MSYSTEM OS=$OSTYPE"', 'uname -o', 'echo "BASH=$BASH $BASH_VERSION"', 'echo "SDK=$SDKMAN_DIR"', 'trap -p DEBUG']
    : ['uname -sr', 'echo "BASH=$BASH $BASH_VERSION"', 'echo "PS1=[$PS1]"', 'alias ll', 'll -d / | head -1', 'trap -p DEBUG; echo "PC=[$PROMPT_COMMAND]"', 'echo "WSL=$WSL_DISTRO_NAME"'];
  for (const c of cmds) { await page.keyboard.type(c, { delay: 12 }); await page.keyboard.press('Enter'); await page.waitForTimeout(1500); }
  console.log('--- after commands ---\n' + (await screen()).slice(-22).join('\n'));
  console.log('shot', await app.shot(`QA-308-pass2-after-profile-${slug(p)}-which-bash`));
  await page.keyboard.type('exit'); await page.keyboard.press('Enter'); await page.waitForTimeout(1500);
  await closeTab(page, tab);
}
console.log('errors', JSON.stringify(app.errors.slice(0, 3)));
await app.done();
