// Tasks verify 10 (QA-297 / QA-296): TaskProjectSelect and TaskPicker by keyboard, search by folder, "No project", archived group.
// Nothing is saved (New Task form is abandoned). Instance 2 (CDP :9223).
//   CDP_PORT=9223 node .claude/qa/scripts/QA-tasks-verify-10-pickers-keyboard.mjs
process.env.CDP_PORT ??= '9223';
process.env.CDP_TIMEOUT ??= '30000';
const { open } = await import('./app.mjs');
const app = await open('tasks/create');
const { page } = app;
const vshot = (name) => page.screenshot({ path: new URL(`../shots/${name}.png`, import.meta.url).pathname.replace(/^\//, '') });
let bad = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) bad++; };
await page.locator('#title').waitFor({ timeout: 60000 });
const proj = page.locator('#project');
// let the 213 projects load: poll the closed trigger's list by opening it; report how long it took
const t0 = Date.now();
await proj.click();
let n = 0;
for (let i = 0; i < 60; i++) { n = await page.getByRole('option').count(); if (n > 1) break; await page.waitForTimeout(1000); }
console.log(`projects list ready after ${Math.round((Date.now() - t0) / 1000)} s from first open (options: ${n})`);
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
// label click focuses/opens?
await page.locator('label[for="project"]').click();
await page.waitForTimeout(400);
console.log('after clicking the "Project" label: expanded =', await proj.getAttribute('aria-expanded'), '| focused =', await page.evaluate(() => document.activeElement?.id));
await page.keyboard.press('Escape');
// keyboard-only
await page.locator('#description').focus();
await page.keyboard.press('Tab');
console.log('Tab from Description lands on:', await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName));
await page.keyboard.press('Enter');
await page.waitForTimeout(500);
console.log('Enter opens it:', await proj.getAttribute('aria-expanded'), '| focus in search box:', await page.evaluate(() => document.activeElement?.getAttribute('placeholder')));
const heads = await page.locator('[data-slot="command-group-heading"], [cmdk-group-heading]').allInnerTexts();
console.log('group headings:', JSON.stringify(heads));
const total = await page.getByRole('option').count();
console.log('total options:', total);
// search by folder
await page.keyboard.type('portal-desktop');
await page.waitForTimeout(500);
const byFolder = (await page.getByRole('option').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
console.log('search by folder "portal-desktop":', JSON.stringify(byFolder.slice(0, 5)));
check(byFolder.some((t) => /portal_desktop/.test(t)), 'search by folder finds portal_desktop');
await page.keyboard.press('ArrowDown');
await page.keyboard.press('Enter');
await page.waitForTimeout(500);
console.log('chosen by keyboard:', JSON.stringify((await proj.innerText()).trim()), '| popover closed:', await proj.getAttribute('aria-expanded'), '| focus back on:', await page.evaluate(() => document.activeElement?.id));
// pick No project again
await proj.click(); await page.waitForTimeout(400);
await page.getByRole('option', { name: 'No project' }).click(); await page.waitForTimeout(300);
check((await proj.innerText()).trim() === 'No project', '"No project" clears the field');
// unmatched search
await proj.click(); await page.waitForTimeout(300);
await page.keyboard.type('zzzzqqq'); await page.waitForTimeout(400);
console.log('no match text:', JSON.stringify(await page.getByText('No projects found.').count()));
await vshot('QA-297-after-project-picker-no-match');
await page.keyboard.press('Escape');
// archived group: scroll the unfiltered list
await proj.click(); await page.waitForTimeout(400);
const hasArchived = await page.locator('[data-slot="command-group-heading"], [cmdk-group-heading]').filter({ hasText: 'Archived' }).count();
console.log('"Archived" group present in the unfiltered list:', hasArchived);
await page.keyboard.press('Escape');
await app.done();
process.exitCode = bad ? 1 : 0;
console.log(bad ? `${bad} FAILED` : 'ALL PASS');
