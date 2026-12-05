// QA-277: what the header Save Changes button does on /settings/learning (instance 2 only).
import { open } from './app.mjs';
const app = await open('settings/learning');
const { page } = app;
await page.waitForTimeout(3000);
await page.getByRole('button', { name: 'Save Changes' }).hover();
await page.waitForTimeout(900);
console.log('tooltip:', JSON.stringify(await page.getByRole('tooltip').allInnerTexts()));
await page.getByRole('button', { name: 'Save Changes' }).click();
await page.waitForTimeout(1200);
const t = (await page.locator('ol[data-sonner-toaster] li, [role="status"]').allInnerTexts());
console.log('toasts:', JSON.stringify(t));
console.log('shot', await app.shot('QA-277-after-header-save-click'));
await app.done();
