// QA-123 verify, step 3: what a click on a stale card sends. approve_device on the timed-out
// "QA timeout test" request must be refused and must not appear under Paired devices.
import { open } from './app.mjs';
const app = await open('devices');
const { page } = app;
await page.getByText('Paired devices').first().waitFor({ timeout: 45000 });
const out = await page.evaluate(async () => {
  const inv = window.__TAURI_INTERNALS__.invoke;
  const list = await inv('list_devices');
  const rows = (Array.isArray(list) ? list : list.devices ?? []).filter((d) => d.device_name?.startsWith('QA ') || d.name?.startsWith('QA '));
  const results = [];
  for (const d of rows) {
    try {
      const r = await inv('approve_device', { request: { device_id: d.device_id, approval_type: 'temporary', capabilities: ['tasks'] } });
      results.push({ approval_type: d.approval_type, approved: d.approved, result: { success: r.success, message: r.message } });
    } catch (e) {
      results.push({ approval_type: d.approval_type, approved: d.approved, refused: String(e?.message ?? e).replace(d.device_id, '<id>') });
    }
  }
  return results;
});
console.log(JSON.stringify(out));
await page.reload();
await page.getByText('Paired devices').first().waitFor({ timeout: 45000 });
await page.waitForTimeout(1500);
console.log((await page.locator('main').innerText()).split(String.fromCharCode(10)).filter(Boolean).join(' | '));
console.log(await app.shot('QA-123-after-devices-no-ghost-pairing'));
await app.done();
