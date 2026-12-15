// QA-228 neighbourhood: how the Details Sheet closes (Escape, outside click, close button?).
import { open } from './app.mjs';
const app = await open('projects/39', { width: 1024, height: 600 });
const { page } = app;
await page.waitForTimeout(4000);
const dlg = page.getByRole('dialog');
await page.getByRole('button', { name: 'Project details' }).click(); await page.waitForTimeout(600);
console.log('open:', await dlg.count(), '| buttons in sheet:', await dlg.getByRole('button').evaluateAll((b) => b.map((x) => x.getAttribute('aria-label') ?? x.textContent.trim())));
await page.keyboard.press('Escape'); await page.waitForTimeout(500);
console.log('after Escape:', await dlg.count(), '| focus returned to:', await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent?.trim()));
await page.getByRole('button', { name: 'Project details' }).click(); await page.waitForTimeout(600);
await page.mouse.click(400, 400); await page.waitForTimeout(500);
console.log('after outside click:', await dlg.count());
// tab switch while Sheet-folded: Details button on non-overview tabs
await page.getByRole('tab', { name: 'Backup' }).click(); await page.waitForTimeout(500);
console.log('Backup tab: Details button visible:', await page.getByRole('button', { name: 'Project details' }).isVisible().catch(() => false));
await app.done();
