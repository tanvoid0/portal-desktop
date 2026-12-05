// After Stop on the project page: what does the "How to run this" Start row show over the next seconds?
import { open } from './app.mjs';
const app = await open('projects/278');
const { page } = app;
await page.getByText('QA Run A', { exact: true }).first().waitFor({ timeout: 20000 });
await page.waitForTimeout(2000);
await page.getByRole('button', { name: 'Run', exact: true }).first().click();
await page.waitForTimeout(3500);
const row = async () => { const t = await page.locator('main').innerText(); const m = t.match(/Start —[^\n]*\n([\s\S]*?)Build —/); return (m?.[1] ?? '?').replace(/\n+/g, ' | ').trim(); };
console.log('while running:', await row());
await page.getByRole('button', { name: 'Stop', exact: true }).first().click();
await page.waitForTimeout(500);
const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog')).first();
if (await dlg.count()) { console.log('confirm:', (await dlg.innerText()).replace(/\s+/g, ' ')); await dlg.getByRole('button', { name: 'Stop', exact: true }).click(); }
for (let i = 1; i <= 6; i++) { await page.waitForTimeout(700); console.log(`+${i * 0.7}s:`, await row()); }
console.log('shot', await app.shot('sweep-project-stopped-run-state'));
await app.done();
