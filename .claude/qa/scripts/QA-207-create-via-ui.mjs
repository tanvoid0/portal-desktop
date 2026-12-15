// QA-207: create the Expo fixture through the Create Project form (the owner's flow), land on the project, open Actions,
// and report how the catalog fills in. Takes one named shot at the end.
//   node .claude/qa/scripts/QA-207-create-via-ui.mjs
import { open } from './app.mjs';
import { dismissVault } from './util.mjs';
const FIX = 'C:/Users/tanvo/AppData/Local/Temp/claude/s/176956187959/scratchpad/qa-verify/' + (process.argv[2] ?? 'qa-verify-expo-ui');
const app = await open('projects/create');
const { page } = app;
await dismissVault(page);
await page.getByPlaceholder('C:\\projects\\my-app').fill(FIX.replace(/\//g, '\\'));
await page.getByPlaceholder('Filled from package.json or the folder name').fill((process.argv[3] ?? 'QA Verify Expo UI'));
await page.waitForTimeout(4000);
console.log('form after path:', (await page.locator('main').innerText()).replace(/\n+/g, ' | ').slice(0, 700));
await page.getByRole('button', { name: 'Create Project' }).click();
await page.waitForURL(/\/projects\/\d+/, { timeout: 30000 }).catch(() => console.log('no redirect, url', page.url()));
console.log('landed', page.url());
const id = page.url().match(/projects\/(\d+)/)?.[1];
await page.goto(new URL(`/projects/${id}?tab=actions`, page.url()).href);
const t0 = Date.now();
let last = '';
for (let i = 0; i < 40; i++) {
  await page.waitForTimeout(1000);
  const names = await page.locator('main h3, main [data-slot="card-title"]').allInnerTexts().catch(() => []);
  const s = names.map((x) => x.trim()).filter(Boolean).join(',');
  if (s !== last) { console.log(`${Date.now() - t0}ms`, s); last = s; }
}
console.log('runs with:', await page.getByText(/Auto \((detected|default)/).first().innerText().catch(() => '?'));
console.log(await app.shot('QA-207-after-' + (process.argv[4] ?? 'expo-created-via-form') + '-actions'));
await app.done();
