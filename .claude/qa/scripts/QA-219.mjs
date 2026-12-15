// QA-219 / QA-234 verify (browser mode on the dev daemon, dev data only).
// Usage: node .claude/qa/scripts/QA-219.mjs <step> [args]
//   create <folder name...>   create projects "QA verify ..." from the scratch fixtures dir
//   list                      print the list rows + screenshot
import { open } from './app.mjs';
const FIX = 'C:\\Users\\tanvo\\AppData\\Local\\Temp\\claude\\s\\176956187959\\scratchpad\\qa-fixtures\\';
const [step = 'list', ...rest] = process.argv.slice(2);
const app = await open(step === 'create' ? 'projects/create' : 'projects');
const { page } = app;
await page.waitForTimeout(3000);
if (step === 'create') {
  for (const folder of rest) {
    await page.goto('http://localhost:1420/projects/create');
    await page.waitForTimeout(1500);
    const path = page.getByLabel(/Project Path/);
    await path.fill(FIX + folder);
    await path.blur();
    await page.waitForTimeout(2500);
    console.log('name field:', await page.locator('#name').inputValue());
    console.log('notices:', await page.locator('[role=alert]').allInnerTexts());
    await page.getByRole('button', { name: 'Create Project' }).click();
    await page.waitForTimeout(2500);
    console.log('after create url:', page.url());
  }
} else {
  console.log((await page.locator('main').innerText()).replace(/\n+/g, ' | ').slice(0, 1500));
}
await app.done();
