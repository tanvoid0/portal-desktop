// QA-200 live 7: Mongo pane destructive confirm on mongod's own capped local.startup_log. The dialog is ONLY looked at and CANCELLED.
import { connect, setTheme, go, scan, report, measure, shot } from './QA-200-live-lib.mjs';
const app = await connect(); const { page } = app;
await page.locator('main').first().waitFor({ timeout: 60000 });
// This branch's frontend predates QA-249 and cannot enable Mongo editing against main's backend, so the test fakes ONE
// boolean (editable) in the db_list_sources reply. The backend stays read only, so no write could go through.
await page.addInitScript(() => {
  const real = window.fetch.bind(window);
  window.fetch = async (url, opts) => {
    const res = await real(url, opts);
    if (!String(url).includes('db_list_sources')) return res;
    const data = await res.clone().json();
    for (const s of data) if (s.engine === 'mongodb') s.editable = true;
    return new Response(JSON.stringify(data), { status: res.status, headers: res.headers });
  };
});
await go(page, '/database');
const main = page.locator('main');
await main.getByRole('button', { name: 'local', exact: true }).click(); await page.waitForTimeout(1200);
await main.getByRole('button', { name: /startup_log/ }).first().click(); await page.waitForTimeout(2000);
await main.getByRole('button', { name: /^"/ }).first().click(); await page.waitForTimeout(1000);
if (!(await main.getByRole('button', { name: /delete/i }).count())) { console.log('no Delete button; pane buttons:', (await main.getByRole('button').allInnerTexts()).filter((t) => !t.startsWith('"')).slice(-8)); process.exit(1); }
for (const dark of [true, false]) {
  const t = dark ? 'dark' : 'light';
  await setTheme(page, dark);
  const trigger = main.getByRole('button', { name: /delete/i }).first();
  report(`${t} pane Delete button`, [await measure(trigger)]);
  await trigger.click();
  const dlg = page.getByRole('alertdialog'); await dlg.waitFor(); await page.waitForTimeout(500);
  const act = dlg.getByRole('button').filter({ hasNotText: /cancel/i }).last();
  await page.mouse.move(0, 0); await page.waitForTimeout(300);
  report(`${t} mongo confirm rest `, [await measure(act)]);
  await act.hover(); await page.waitForTimeout(400);
  report(`${t} mongo confirm hover`, [await measure(act)]);
  await page.mouse.move(0, 0); await page.waitForTimeout(300);
  await shot(page, `QA-200-after-mongo-delete-confirm-${t}`, dlg);
  await dlg.getByRole('button', { name: /cancel/i }).click(); await dlg.waitFor({ state: 'detached' });
}
await app.done();
