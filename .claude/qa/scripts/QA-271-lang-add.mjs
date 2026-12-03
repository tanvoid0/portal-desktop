import { open } from './app.mjs';
const app = await open('settings/languages'); const p = app.page;
await p.waitForTimeout(3500);
await p.getByRole('tab', { name: /Suggested/ }).click(); await p.waitForTimeout(800);
await p.evaluate(() => { const e=[...document.querySelectorAll('*')].find(x=>x.children.length===0&&x.textContent.trim()==='F#'); let r=e; while(r&&!r.querySelector('button')) r=r.parentElement; r.querySelector('button').click(); }); await p.waitForTimeout(900);
await app.shot('sweep-settings-languages-add-dialog');
console.log(await p.locator('[role=dialog]').allInnerTexts());
const dlg = p.getByRole('dialog');
if (await dlg.count()) { await dlg.getByRole('button', { name: /add|save|create/i }).last().click(); await p.waitForTimeout(1500); await app.shot('sweep-settings-languages-after-add'); }
console.log((await p.locator('body').innerText()).match(/Your Languages \(\d+\)/)?.[0]);
await app.done();
