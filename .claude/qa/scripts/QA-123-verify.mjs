// QA-123 verify, step 1: while the /pair/request for "QA timeout test" is still waiting, look at the
// Devices page WITHOUT reloading later. Step 2 (QA-123-verify-after.mjs) runs after the 408.
import { open } from './app.mjs';
const app = await open('devices');
const { page } = app;
await page.getByText('QA timeout test').first().waitFor({ timeout: 45000 });
await page.waitForTimeout(1500);
console.log((await page.locator('body').innerText()).split(String.fromCharCode(10)).filter(Boolean).slice(-30).join(' | '));
console.log(await app.shot('QA-123-after-pending-while-waiting'));
await app.done();
