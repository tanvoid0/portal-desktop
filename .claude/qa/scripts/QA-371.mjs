// QA-371: Quick Run ignores the project's detected package manager.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-371.mjs
// Needs "QA pnpm" (unpinned, pnpm-lock.yaml) and "QA bare" (no manifest). Previews only, runs nothing.
// Pins QA bare to yarn for the second case and clears the pin again.
import { open } from './app.mjs';

const app = await open('automation/run');
const { page } = app;
const call = (c, a) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [c, a]);
const bare = (await call('get_all_projects')).find((p) => p.name === 'QA bare');
await call('set_project_package_manager_override', { id: bare.id, packageManager: 'yarn' });
try {
  await page.reload();
  await page.getByText('Or pick a registered project').waitFor({ timeout: 20000 });
  await page.waitForTimeout(1000);
  const pm = page.locator('#package-manager');
  const pick = async (name) => {
    await page.getByRole('button', { name: /Select project|Custom path|QA / }).or(page.getByRole('combobox').filter({ hasText: /Select project|Custom path|QA / })).first().click();
    await page.getByRole('option', { name, exact: true }).click();
    await page.waitForTimeout(500);
    const value = (await pm.innerText()).trim();
    console.log(`picked ${name}: Package manager = ${value}`);
    return value;
  };
  const first = await pick('QA pnpm');
  await page.getByRole('button', { name: /CI|Install/ }).first().click();
  await page.getByRole('button', { name: 'Preview' }).click();
  await page.waitForTimeout(2500);
  const commands = [...new Set([...(await page.locator('main').innerText()).matchAll(/\b(?:npm|pnpm|yarn|bun) [a-z][^\n]{0,30}/g)].map((m) => m[0]))];
  console.log('preview commands for QA pnpm:', JSON.stringify(commands));
  await app.shot('QA-371-before-quick-run-pnpm-project-says-npm');
  await pick('QA bare');
  const after = await pick('QA pnpm');
  await app.shot('QA-371-before-quick-run-pnpm-project-keeps-yarn');
  console.log(first !== 'pnpm' || after !== 'pnpm' ? `REPRODUCED: unpinned pnpm project shows "${first}", then "${after}" after a yarn-pinned one` : 'not reproduced');
} finally {
  await call('set_project_package_manager_override', { id: bare.id, packageManager: null });
  await app.done();
}
