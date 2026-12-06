// QA-320 live helper: dismiss the vault dialog ("Not now"), make sure a PowerShell tab and a Git Bash tab exist, write their titles to argv[2] as {ps,bash}.
import { writeFileSync } from 'node:fs';
import { open, tabsOf } from './term-helpers.mjs';
const app = await open('terminal'); const { page } = app; await page.waitForTimeout(5000);
await page.getByRole('button', { name: 'Not now' }).click({ timeout: 1500 }).catch(() => {});
let tabs = await tabsOf(page).catch(() => []);
const create = async (shellName) => { await page.getByRole('combobox').first().click(); await page.getByRole('option', { name: shellName, exact: true }).click(); await page.waitForTimeout(500); await page.getByRole('button', { name: 'New tab' }).click(); await page.waitForTimeout(6000); };
const find = (list, re) => list.find((t) => re.test(t.shell ?? ''));
if (!find(tabs, /powershell/i)) await create('PowerShell');
if (!find(tabs, /bash/i)) await create('Git Bash');
tabs = await tabsOf(page).catch(() => []);
console.log('tabs', JSON.stringify(tabs));
writeFileSync(process.argv[2], JSON.stringify({ ps: find(tabs, /powershell/i)?.title, bash: find(tabs, /bash/i)?.title }));
await app.done();
