// QA-219 verify: explicit open/close of a group wins and persists; deletes only the QA fixtures delta + gamma.
import { open } from './app.mjs';
const app = await open('projects');
const { page } = app;
await page.waitForTimeout(3500);
const header = () => page.getByRole('button', { name: /scratchpad\/qa-fixtures/ });
const visible = async () => {
  const out = [];
  for (const n of ['alpha', 'beta', 'gamma', 'delta']) {
    const l = page.getByText(`QA verify ${n}`, { exact: true });
    if ((await l.count()) && (await l.first().isVisible())) out.push(n);
  }
  return out;
};
console.log('0 initial (4 rows, nothing recent):', await visible(), 'aria-expanded', await header().getAttribute('aria-expanded'));
await header().click();
await page.waitForTimeout(500);
console.log('1 after clicking header:', await visible());
await page.reload(); await page.waitForTimeout(3500);
console.log('2 after reload (explicit open persists):', await visible());
console.log('shot', await app.shot('QA-219-after-group-explicit-open-reload'));

async function del(name) {
  await page.getByRole('button', { name: `Actions for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Delete from Portal' }).click();
  await page.waitForTimeout(1500);
}
await del('QA verify delta');
await del('QA verify gamma');
console.log('3 after deleting delta+gamma:', await visible());

// explicit close, then reload
await header().click();
await page.waitForTimeout(500);
console.log('4 after closing explicitly:', await visible());
await page.reload(); await page.waitForTimeout(3500);
console.log('5 after reload (explicit close persists, 2 rows):', await visible());
console.log('shot', await app.shot('QA-219-after-group-explicit-close-two-rows'));

// add a project to the explicitly closed group
await page.goto('http://localhost:1420/projects/create'); await page.waitForTimeout(1500);
const path = page.getByLabel(/Project Path/);
await path.fill('C:\\Users\\tanvo\\AppData\\Local\\Temp\\claude\\s\\176956187959\\scratchpad\\qa-fixtures\\QA verify gamma');
await path.blur(); await page.waitForTimeout(2500);
await page.getByRole('button', { name: 'Create Project' }).click();
await page.waitForTimeout(2500);
await page.goto('http://localhost:1420/projects'); await page.waitForTimeout(3500);
console.log('6 added to explicitly closed group:', await visible(), 'header text:', await header().innerText());
console.log('shot', await app.shot('QA-219-after-add-to-explicitly-closed-group'));
await app.done();
