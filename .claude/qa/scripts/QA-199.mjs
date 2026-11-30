// QA-199 repro: a File workflow with `foreach`, run from the Actions catalog, runs the action once
// with ITEM unset and reports success. Self-contained: makes its own project in the OS temp folder,
// runs only `node` one-liners there, and removes the project again.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from './app.mjs';

const dir = mkdtempSync(join(tmpdir(), 'qa-199-'));
mkdirSync(join(dir, '.portal'));
writeFileSync(join(dir, 'item.js'), "console.log('qa item=' + process.env.ITEM);\n");
writeFileSync(
  join(dir, '.portal', 'pipeline.yml'),
  `version: 1
actions:
  qa-fan: { name: QA Fan, run: node item.js }
workflows:
  qa-fanout:
    name: QA Fan-out
    steps:
      - { action: qa-fan, foreach: { items: [alpha, beta, gamma] } }
`
);

const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const project = await invoke('create_project', { name: 'QA foreach repro', path: dir.replace(/\\/g, '/') });
try {
  await page.goto(new URL(`/projects/${project.id}?tab=actions`, page.url()).href);
  const title = page.locator('main').getByText('QA Fan-out', { exact: true }).filter({ visible: true }).first();
  await title.waitFor({ timeout: 60000 });
  await title.locator('xpath=ancestor::*[.//button[normalize-space()="Run"]][1]').getByRole('button', { name: 'Run', exact: true }).click();
  await page.waitForTimeout(12000);
  await page.goto(new URL(`/projects/${project.id}?tab=actions&sub=history`, page.url()).href);
  const rows = page.locator('main button').filter({ hasText: 'node item.js' });
  await rows.first().waitFor({ timeout: 45000 });
  console.log('item.js runs (expected 3):', await rows.count());
  await rows.first().click();
  await page.waitForTimeout(2000);
  console.log('output:', (await page.locator('main').innerText()).match(/qa item=\S+/g));
} finally {
  await invoke('delete_project', { id: project.id }).catch((e) => console.log('cleanup:', String(e)));
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    console.log('temp folder still held by the app, remove later:', dir);
  }
  await app.done();
}
