// QA-201 repro: running a release workflow or its publishing step from the Actions catalog asks
// first; everyday checks do not. Self-contained: its own temp project, whose "publish" only writes a
// marker file. Set QA_TMP to choose where the project goes.
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from './app.mjs';

const dir = mkdtempSync(join(process.env.QA_TMP ?? tmpdir(), 'qa-201-'));
const marker = (name) => join(dir, name);
mkdirSync(join(dir, '.portal'));
for (const [script, out] of [
  ['check.js', 'checked.txt'],
  ['publish.js', 'published.txt'],
]) {
  writeFileSync(join(dir, script), `require('fs').writeFileSync('${out}', '1');\n`);
}
writeFileSync(
  join(dir, '.portal', 'pipeline.yml'),
  `version: 1
release: { ship: ship }
actions:
  qa-check: { name: QA Check, run: node check.js }
  qa-publish: { name: QA Publish, run: node publish.js }
workflows:
  ship:
    name: QA Ship
    steps:
      - action: qa-check
      - { action: qa-publish, needs: [qa-check] }
`
);

const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) =>
  page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const project = await invoke('create_project', {
  name: 'QA release guard',
  path: dir.replace(/\\/g, '/'),
});
let failed = 0;
const check = (what, ok) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed++;
};
try {
  await page.goto(new URL(`/projects/${project.id}?tab=actions`, page.url()).href);
  const runIn = (card) =>
    card
      .filter({ visible: true })
      .first()
      .locator('xpath=ancestor::*[.//button[normalize-space()="Run"]][1]')
      .getByRole('button', { name: 'Run', exact: true });
  const ship = runIn(page.locator('main').getByText('QA Ship', { exact: true }));
  const publish = runIn(page.locator('main code').filter({ hasText: 'node publish.js' }));
  const everyday = runIn(page.locator('main code').filter({ hasText: 'node check.js' }));
  await ship.waitFor({ timeout: 60000 });
  const dialog = page.getByRole('alertdialog');

  for (const [label, button, shot] of [
    ['release workflow', ship, 'QA-201-after-ship-asks'],
    ['publishing step', publish, 'QA-201-after-publish-asks'],
  ]) {
    await button.click();
    await dialog.waitFor({ timeout: 15000 });
    console.log((await dialog.innerText()).replace(/\n+/g, ' | '));
    await app.shot(shot);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await page.waitForTimeout(4000);
    check(`${label}: Cancel runs nothing`, !existsSync(marker('published.txt')) && !existsSync(marker('checked.txt')));
    check(`${label}: Run is enabled again`, await button.isEnabled());
  }

  await everyday.click();
  await page.waitForTimeout(8000);
  check('everyday check: no dialog', (await dialog.count()) === 0);
  check('everyday check: ran', existsSync(marker('checked.txt')));

  // Running something moves the page to History: back to the catalog first.
  await page.goto(new URL(`/projects/${project.id}?tab=actions`, page.url()).href);
  await publish.click();
  await dialog.getByRole('button', { name: 'Run anyway' }).click();
  await page.waitForTimeout(8000);
  check('Run anyway runs the step', existsSync(marker('published.txt')));
} catch (e) {
  check(`script stopped: ${String(e).split('\n')[0]}`, false);
} finally {
  await invoke('delete_project', { id: project.id }).catch((e) => console.log('cleanup:', String(e)));
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    console.log('temp folder still held by the app, remove later:', dir);
  }
  console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
  await app.done();
}
