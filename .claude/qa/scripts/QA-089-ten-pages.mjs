// QA-089 live: open the ten cloud list routes and report whether the list page (and so useResourceActions) can mount at all.
// Reads only; presses nothing (no "Retry", no "Automatic setup").
//   (from D:\projects\portal-desktop)  CDP_PORT=9223 node <this file>
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';
const slugs = ['pods', 'services', 'deployments', 'statefulsets', 'daemonsets', 'jobs', 'cronjobs', 'configmaps', 'secrets', 'ingress'];
const app = await open('cloud/pods');
const { page } = app;
for (const slug of slugs) {
  await page.goto(new URL(`/cloud/${slug}`, page.url()).href);
  await page.waitForLoadState('load');
  await page.waitForTimeout(3500);
  const text = (await page.locator('main').innerText()).replace(/\n+/g, ' | ');
  const guard = /Cluster Connection Required/.test(text);
  const rows = await page.locator('main table tbody tr').count();
  console.log(`/cloud/${slug}: ${guard ? 'CloudConnectionGuard ("Cluster Connection Required", no kubeconfig)' : 'LIST PAGE'} | table rows ${rows} | ${text.slice(0, 90)}`);
}
await app.done();
