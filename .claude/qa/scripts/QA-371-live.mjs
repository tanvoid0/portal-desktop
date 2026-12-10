// QA-371 live: Quick Run's "Package manager" follows the picked project's detected/pinned manager.
//   (from D:\projects\portal-desktop)  CDP_PORT=9223 node <this file> setup|preview|run|cleanup
// Fixtures: D:\build\qa-fixtures\qa371-{pnpm,bare,cargo}; projects "QA pnpm" (unpinned, pnpm-lock.yaml),
// "QA bare" (no manifest, pinned yarn by this script), "QA cargo" (Cargo.toml). Previews; "run" runs only
// `pnpm install` in the dependency-free QA pnpm folder.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const mode = process.argv[2] ?? 'preview';
const base = 'D:\\build\\qa-fixtures';
const dirs = { 'QA pnpm': join(base, 'qa371-pnpm'), 'QA bare': join(base, 'qa371-bare'), 'QA cargo': join(base, 'qa371-cargo') };

const app = await open('projects');
const { page } = app;
const call = (c, a) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [c, a]);
const find = async (name) => (await call('get_all_projects')).find((p) => p.name === name);

if (mode === 'setup') {
  for (const d of Object.values(dirs)) {
    rmSync(d, { recursive: true, force: true });
    mkdirSync(d, { recursive: true });
  }
  writeFileSync(join(dirs['QA pnpm'], 'package.json'), '{ "name": "qa371-pnpm", "version": "1.0.0", "private": true }\n');
  writeFileSync(
    join(dirs['QA pnpm'], 'pnpm-lock.yaml'),
    "lockfileVersion: '9.0'\n\nsettings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\n\nimporters:\n\n  .: {}\n"
  );
  writeFileSync(join(dirs['QA bare'], 'README.txt'), 'QA fixture\n');
  writeFileSync(join(dirs['QA cargo'], 'Cargo.toml'), '[package]\nname = "qa371-cargo"\nversion = "0.0.0"\nedition = "2021"\n');
  for (const [name, d] of Object.entries(dirs)) {
    let p = await find(name);
    if (!p) p = await call('create_project', { name, path: d.replace(/\\/g, '/') });
    await call('refresh_project_metadata', { id: p.id });
    console.log('project', name, p.id);
  }
  const bare = await find('QA bare');
  await call('set_project_package_manager_override', { id: bare.id, packageManager: 'yarn' });
  console.log('QA bare pinned to yarn');
  await app.done();
} else if (mode === 'cleanup') {
  for (const name of Object.keys(dirs)) {
    const p = await find(name);
    if (p) {
      await call('delete_project', { id: p.id }).catch((e) => console.log('cleanup', name, String(e)));
      console.log('deleted project', name, p.id);
    }
  }
  for (const d of Object.values(dirs)) {
    try {
      rmSync(d, { recursive: true, force: true });
    } catch {
      console.log('folder still held, remove later:', d);
    }
  }
  await app.done();
} else {
  const pnpm = await find('QA pnpm');
  await page.goto(new URL(`/projects/${pnpm.id}?tab=actions`, page.url()).href);
  await page.getByText('Runs with').first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(2500);
  console.log('Actions of QA pnpm:', (await page.locator('main').innerText()).match(/Runs with[\s\S]{0,60}/)?.[0].replace(/\s+/g, ' '));
  console.log('shot', await app.shot('QA-371-after-actions-says-detected-pnpm'));

  await page.goto(new URL('/automation/run', page.url()).href);
  await page.getByText('Or pick a registered project').waitFor({ timeout: 180000 });
  await page.waitForTimeout(1500);
  const pm = page.locator('#package-manager');
  const pick = async (name) => {
    await page.getByRole('button', { name: /Select project|Custom path|QA / }).or(page.getByRole('combobox').filter({ hasText: /Select project|Custom path|QA / })).first().click();
    await page.getByRole('option', { name, exact: true }).click();
    await page.waitForTimeout(1200);
    const value = (await pm.innerText()).trim();
    console.log(`picked ${name}: Package manager = ${value}`);
    return value;
  };
  const cmds = async () => [...new Set([...(await page.locator('main').innerText()).matchAll(/\b(?:npm|pnpm|yarn|bun|cargo) [a-z][^\n]{0,30}/g)].map((m) => m[0]))];
  const first = await pick('QA pnpm');
  await page.getByRole('button', { name: /Install/ }).first().click();
  await page.getByRole('button', { name: 'Preview' }).click();
  await page.waitForTimeout(2500);
  console.log('preview for QA pnpm:', JSON.stringify(await cmds()));
  console.log('shot', await app.shot('QA-371-after-quick-run-pnpm-project-says-pnpm'));
  const yarn = await pick('QA bare');
  console.log('after switching: preview text still shows old commands?', JSON.stringify(await cmds()));
  console.log('shot', await app.shot('QA-371-after-quick-run-yarn-pinned-project'));
  const again = await pick('QA pnpm');
  console.log('shot', await app.shot('QA-371-after-quick-run-pnpm-again-not-yarn'));
  const cargo = await pick('QA cargo');
  console.log('shot', await app.shot('QA-371-after-quick-run-cargo-project'));
  console.log(`RESULT pnpm="${first}" bare(pinned yarn)="${yarn}" pnpm again="${again}" cargo="${cargo}"`);
  if (mode === 'run') {
    await pick('QA pnpm');
    await page.getByRole('button', { name: 'Preview' }).click().catch(() => {});
    console.log('buttons:', JSON.stringify(await page.getByRole('button').allInnerTexts()));
  }
  await app.done();
}
