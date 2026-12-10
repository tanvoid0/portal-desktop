// Live re-check of QA-206, QA-221, QA-222, QA-372 (fixed in 069a450c) on the External drive tab.
// Folder-drive harness, several "QA drive ..." fixture projects (see QA-drive-multi.mjs setup).
//   CDP_PORT=9223 QA_DSHARNESS=... QA_DRIVE_WORK=... node .claude/qa/scripts/QA-drive-multi-verify.mjs rows|select|dialog|actions|bulk [QA_NOSHOT=1]
import { prepare, FIX } from './QA-drive-multi.mjs';
import { multiBridge } from './QA-drive-multi-bridge.mjs';

const part = process.argv[2] ?? 'rows';
const noShot = !!process.env.QA_NOSHOT;
const width = Number(process.env.QA_W ?? 1280);
const height = Number(process.env.QA_H ?? 800);
const dark = !!process.env.QA_DARK;
const tag = `${width}${dark ? '-dark' : ''}`;
const failed = [];
const check = (ok, what) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed.push(what);
};
const b = await multiBridge({ width, height });
const { page } = b;
const shot = async (name) => {
  if (noShot) return;
  console.log('  shot', await b.app.shot(name));
};
const top = async (name) => b.rowOf(name).evaluate((el) => el.scrollIntoView({ block: 'start' }));
const toTop = () =>
  page.evaluate(() => {
    for (let el = document.querySelector('ul.divide-y'); el; el = el.parentElement) el.scrollTop = 0;
  });
const BS = String.fromCharCode(92);
const dest = (name) => `Q:${BS}build${BS}qa-fixtures${BS}drive${BS}${name}`;
const state = (r) => r.joined;

if (part === 'rows') {
  await b.load();
  if (dark) await page.evaluate(() => document.documentElement.classList.add('dark'));
  await page.waitForTimeout(300);
  // QA-206: destination on every row
  for (const [k, expectPrefix] of [
    ['never', 'Will be copied to '],
    ['synced', 'Drive copy: '],
    ['pcNewer', 'Drive copy: '],
    ['driveNewer', 'Drive copy: '],
    ['diverged', 'Drive copy: '],
    ['unfinishedFile', 'Drive copy: '],
    ['unfinishedTag', 'Drive copy: '],
    ['unfinishedOwn', 'Drive copy: '],
    ['dirtyOnly', 'Drive copy: '],
  ]) {
    const r = await b.rowInfo(FIX[k]);
    check(r.text.includes(`${expectPrefix}${dest(FIX[k])}`), `QA-206 ${k}: "${expectPrefix}${dest(FIX[k])}"`);
  }
  let r = await b.rowInfo(FIX.blocked);
  check(r.text.some((l) => l.startsWith('Cannot copy: ') && l.includes(dest(FIX.blocked))), 'QA-206 blocked row names the folder and says Cannot copy');
  check(r.buttons[0]?.disabled && r.buttons[0].title.includes('Move or rename it first'), 'blocked: Copy to drive disabled, tooltip says why');
  r = await b.rowInfo(FIX.never);
  check(r.buttons[0].title.includes(dest(FIX.never)), 'QA-206 button tooltip names the folder');
  // QA-222: sides named
  r = await b.rowInfo(FIX.pcNewer);
  check(/1 uncommitted file on this PC/.test(state(r)), 'QA-222 pc newer: "1 uncommitted file on this PC"');
  r = await b.rowInfo(FIX.driveNewer);
  check(/1 uncommitted file on the drive/.test(state(r)), 'QA-222 drive newer: "1 uncommitted file on the drive"');
  r = await b.rowInfo(FIX.diverged);
  check(/1 uncommitted file on this PC · 1 uncommitted file on the drive/.test(state(r)), 'QA-222 diverged: both sides named');
  r = await b.rowInfo(FIX.dirtyOnly);
  check(/1 uncommitted file on this PC/.test(state(r)), 'QA-222 uncommitted only: "1 uncommitted file on this PC"');
  for (const k of ['driveNewer', 'diverged', 'pcNewer', 'never']) {
    const rr = await b.rowInfo(FIX[k]);
    check(rr.buttons.every((x) => x.title.length > 40), `QA-222 ${k}: every button has a tooltip (${rr.buttons.map((x) => `${x.text}:${x.title.length}ch`).join(', ')})`);
  }
  r = await b.rowInfo(FIX.driveNewer);
  check(r.buttons[0].text === 'Update this PC' && /uncommitted ones too/.test(r.buttons[0].title) && /drive copy is not changed/.test(r.buttons[0].title), 'QA-222 Update this PC tooltip: uncommitted come across, drive unchanged');
  r = await b.rowInfo(FIX.diverged);
  check(r.buttons[0].text === 'Merge into this PC' && /conflict/.test(r.buttons[0].title) && /drive copy is not changed/.test(r.buttons[0].title), 'QA-222 Merge into this PC tooltip: conflicts and drive unchanged');
  // QA-372: no PC clause when this PC has nothing
  for (const k of ['unfinishedFile', 'unfinishedTag']) {
    r = await b.rowInfo(FIX[k]);
    check(/Diverged: drive has /.test(state(r)) && !/PC has/.test(state(r)), `QA-372 ${k}: reads "${state(r).split(' · ')[0].replace(/^.*?Diverged/, 'Diverged')}", no "PC has"`);
  }
  r = await b.rowInfo(FIX.diverged);
  check(/Diverged: PC has 1 commit and 2 files the drive lacks, drive has 1 commit and 2 files the PC lacks/.test(state(r)), 'QA-372 a really diverged row still names both sides');
  // screenshots
  await top(FIX.never);
  await shot(`QA-206-after-row-destinations-${tag}`);
  await top(FIX.driveNewer);
  await shot(`QA-222-after-uncommitted-wording-${tag}`);
  await top(FIX.unfinishedFile);
  await shot(`QA-372-after-diverged-drive-only-${tag}`);
  await top(FIX.blocked);
  await shot(`QA-206-after-folder-in-use-and-missing-${tag}`);
  console.log(failed.length ? `FAILED (${failed.length})` : 'ALL PASSED');
}

if (part === 'select') {
  await b.load();
  if (dark) await page.evaluate(() => document.documentElement.classList.add('dark'));
  const header = () => page.evaluate(() => [...document.querySelectorAll('button')].filter((x) => /^Copy \/ update selected/.test(x.innerText.trim())).map((x) => ({ text: x.innerText.replace(/\s+/g, ' ').trim(), disabled: x.disabled, describedby: x.getAttribute('aria-describedby') }))[0]);
  const bar = async () => (await page.locator('main').innerText()).split('\n').filter((l) => /\bselected$|can be copied/.test(l.trim())).map((l) => l.trim());
  const tick = (k) => b.rowOf(FIX[k]).getByRole('checkbox').click();
  const skipLine = async (k) => (await b.rowInfo(FIX[k])).text.find((l) => l.startsWith('Copy / update selected skips')) ?? null;

  console.log('1. the original steps: one PC-is-behind project, one in sync, both ticked');
  await tick('synced');
  await tick('driveNewer');
  await page.waitForTimeout(300);
  console.log('   bar:', JSON.stringify(await bar()), 'header:', JSON.stringify(await header()));
  check((await bar()).includes('2 selected') && (await bar()).includes('0 of 2 can be copied: 1 already in sync, 1 needs Update this PC'), 'QA-221 "0 of 2 can be copied: 1 already in sync, 1 needs Update this PC"');
  let h = await header();
  check(h.text === 'Copy / update selected (0)' && h.disabled && h.describedby === 'drive-selection-summary', 'QA-221 header button (0), disabled, aria-describedby the summary');
  check(/already in sync/.test((await skipLine('synced')) ?? ''), 'QA-221 in-sync row says why it is skipped: ' + (await skipLine('synced')));
  check(/Use Update this PC/.test((await skipLine('driveNewer')) ?? ''), 'QA-221 drive-newer row says why: ' + (await skipLine('driveNewer')));
  await toTop();
  await shot(`QA-221-after-two-selected-button-zero-${tag}`);

  console.log('2. add a never-copied and a PC-newer project');
  await tick('never');
  await tick('pcNewer');
  await page.waitForTimeout(300);
  console.log('   bar:', JSON.stringify(await bar()));
  h = await header();
  check(h.text === 'Copy / update selected (2)' && !h.disabled, 'button reads (2), enabled');
  check((await bar()).some((l) => l === '2 of 4 can be copied: 1 already in sync, 1 needs Update this PC'), 'summary "2 of 4 can be copied: 1 already in sync, 1 needs Update this PC"');
  check((await skipLine('never')) === null && (await skipLine('pcNewer')) === null, 'copyable rows carry no skip line');
  await toTop();
  await shot(`QA-221-after-four-selected-button-two-${tag}`);

  console.log('3. select all shown (filter "QA drive")');
  await page.getByLabel('Select all shown projects').click();
  await page.waitForTimeout(400);
  const bar3 = await bar();
  console.log('   bar:', JSON.stringify(bar3), 'header:', JSON.stringify(await header()));
  for (const k of ['diverged', 'unfinishedFile', 'unfinishedTag', 'unfinishedOwn', 'dirtyOnly', 'blocked', 'noGit', 'missing']) console.log(`   skip ${k}:`, await skipLine(k));
  const n = (await b.page.locator('main').innerText()).match(/(\d+) selected/)?.[1];
  const m = /^(\d+) of (\d+) can be copied/.exec(bar3.find((l) => /can be copied/.test(l)) ?? '');
  h = await header();
  check(m && Number(m[2]) === Number(n) && h.text === `Copy / update selected (${m[1]})`, `QA-221 selected (${n}), summary (${m?.[0]}) and button (${h.text}) agree`);
  await top(FIX.unfinishedFile);
  await shot(`QA-221-after-select-all-skip-reasons-${tag}`);
  await toTop();
  await shot(`QA-221-after-select-all-top-${tag}`);

  console.log('4. untick everything: summary gone, button (0)');
  await page.getByLabel('Select all shown projects').click();
  await page.waitForTimeout(300);
  check(!(await bar()).some((l) => /can be copied/.test(l)), 'summary line gone with nothing selected');
  h = await header();
  check(h.text === 'Copy / update selected (0)' && h.disabled && !h.describedby, 'button (0) disabled, no stale aria-describedby');
  console.log(failed.length ? `FAILED (${failed.length})` : 'ALL PASSED');
}

if (part === 'dialog') {
  await b.load();
  const dlg = () => page.getByRole('alertdialog').or(page.getByRole('dialog')).first();
  await b.rowOf(FIX.diverged).getByRole('button', { name: 'Overwrite drive', exact: true }).click();
  await dlg().waitFor();
  const t = await dlg().innerText();
  console.log('   dialog:', JSON.stringify(t));
  check(t.includes(FIX.diverged) && t.includes(dest(FIX.diverged)), 'QA-206 Overwrite confirm names the project and the drive folder');
  await shot(`QA-206-after-overwrite-confirm-names-folder-${tag}`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  check(b.applies.length === 0, 'cancel sends nothing');
  console.log(failed.length ? `FAILED (${failed.length})` : 'ALL PASSED');
}

if (part === 'actions') {
  await b.load();
  const lines = async (k) => (await b.rowInfo(FIX[k])).text;
  console.log('1. Copy to drive on the never-copied project');
  await b.rowOf(FIX.never).getByRole('button', { name: 'Copy to drive', exact: true }).click();
  await page.waitForTimeout(3500);
  let t = await lines('never');
  console.log('   ', t.join(' | '));
  check(t.some((l) => /^Copied \d+ files? \(.*\) to /.test(l) && l.endsWith(dest(FIX.never))), 'QA-206 result line names the folder: ' + t.find((l) => /^Copied/.test(l)));
  check(t.includes('In sync') || t.some((l) => l.startsWith('Drive copy: ')), 'row now says Drive copy: / In sync');
  await top(FIX.never);
  await shot(`QA-206-after-copied-line-names-folder-${tag}`);
  console.log('2. Update this PC on the drive-newer project');
  await b.rowOf(FIX.driveNewer).getByRole('button', { name: 'Update this PC', exact: true }).click();
  await page.waitForTimeout(3500);
  t = await lines('driveNewer');
  console.log('   ', t.join(' | '));
  check(t.some((l) => /^Copied \d+ files? \(.*\) from /.test(l) && l.includes(dest(FIX.driveNewer)) && l.endsWith('to this PC')), 'QA-206 result line "from <folder> to this PC": ' + t.find((l) => /^Copied/.test(l)));
  await top(FIX.driveNewer);
  await shot(`QA-206-after-copied-from-drive-line-${tag}`);
  console.log('3. Overwrite drive on the diverged project (confirm, then do it)');
  await b.rowOf(FIX.diverged).getByRole('button', { name: 'Overwrite drive', exact: true }).click();
  const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog')).first();
  await dlg.waitFor();
  await dlg.getByRole('button', { name: 'Overwrite drive', exact: true }).click();
  await page.waitForTimeout(3500);
  t = await lines('diverged');
  console.log('   ', t.join(' | '));
  check(t.some((l) => /^Copied \d+ files? \(.*\) to /.test(l) && l.endsWith(dest(FIX.diverged))), 'result line after Overwrite names the folder');
  console.log('4. Update drive on the PC-newer project (drive-only git data: confirm first)');
  await b.rowOf(FIX.pcNewer).getByRole('button', { name: 'Update drive', exact: true }).click();
  await dlg.waitFor();
  const text = await dlg.innerText();
  console.log('   dialog:', JSON.stringify(text));
  check(text.includes(`Updating the drive copy at ${dest(FIX.pcNewer)} deletes`), 'QA-206 drive-only git data confirm names the folder');
  await shot(`QA-206-after-drive-only-git-data-confirm-names-folder-${tag}`);
  await dlg.getByRole('button', { name: 'Update and delete' }).click();
  await page.waitForTimeout(3500);
  t = await lines('pcNewer');
  console.log('   ', t.join(' | '));
  check(t.some((l) => /^Copied \d+ files? \(.*\) to /.test(l) && l.endsWith(dest(FIX.pcNewer))), 'result line after the confirmed update names the folder: ' + t.find((l) => /^Copied/.test(l)));
  console.log('5. Update drive on the uncommitted-only project (how a small copy is worded)');
  await b.rowOf(FIX.dirtyOnly).getByRole('button', { name: 'Update drive', exact: true }).click();
  await page.waitForTimeout(3500);
  t = await lines('dirtyOnly');
  console.log('   ', t.join(' | '));
  console.log('   apply calls', JSON.stringify(b.applies.map((a) => [a.name, a.direction, a.force, a.confirmRemoval])));
  console.log(failed.length ? `FAILED (${failed.length})` : 'ALL PASSED');
}

if (part === 'one') {
  // How a one-file copy is worded (QA-378 "Copied 1 files"): the drive holds one uncommitted edit the PC lacks.
  const { run, DRIVE } = await import('./drive-sync-folder.mjs');
  const { join } = await import('node:path');
  const { writeFileSync } = await import('node:fs');
  const { pcOf } = await import('./QA-drive-multi.mjs');
  const pc = pcOf(FIX.synced);
  const { git } = await import('./drive-sync-folder.mjs');
  const st = run('status', pc, DRIVE);
  writeFileSync(join(DRIVE, st.ok.driveFolder, 'a.txt'), 'edited on the drive only');
  await b.load();
  console.log('   before:', (await b.rowInfo(FIX.synced)).joined);
  await b.rowOf(FIX.synced).getByRole('button', { name: 'Update this PC', exact: true }).click();
  await page.waitForTimeout(3500);
  const t = (await b.rowInfo(FIX.synced)).text;
  console.log('   after:', t.join(' | '));
  check(t.some((l) => /^Copied 1 file [(]/.test(l)), 'one file reads "Copied 1 file (...)": ' + t.find((l) => /^Copied/.test(l)));
  console.log(failed.length ? `FAILED (${failed.length})` : 'ALL PASSED');
}

if (part === 'bulk') {
  await b.load();
  const tick = (k) => b.rowOf(FIX[k]).getByRole('checkbox').click();
  for (const k of ['never', 'synced', 'pcNewer', 'driveNewer', 'diverged', 'blocked']) await tick(k);
  await page.waitForTimeout(300);
  const before = (await page.locator('main').innerText()).split('\n').filter((l) => /can be copied|selected$/.test(l.trim()));
  console.log('   before:', JSON.stringify(before));
  await page.getByRole('button', { name: /^Copy \/ update selected \(2\)$/ }).click();
  await page.waitForTimeout(500);
  await shot(`QA-221-after-bulk-running-${tag}`);
  // the PC-newer project has git data only on the drive, so the run stops at the confirm until it is answered
  const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog')).first();
  await dlg.waitFor({ timeout: 120000 });
  const dtext = await dlg.innerText();
  console.log('   mid-run dialog:', JSON.stringify(dtext));
  check(dtext.includes(dest(FIX.pcNewer)), 'QA-206 the confirm that interrupts a bulk run names which folder it is about');
  await shot(`QA-206-after-bulk-confirm-names-folder-${tag}`);
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  for (let i = 0; i < 120; i++) {
    if ((await page.locator('main [role=status]').allInnerTexts()).some((s) => /^Finished|^Stopped/.test(s))) break;
    await page.waitForTimeout(500);
  }
  const status = await page.locator('main [role=status]').allInnerTexts();
  console.log('   summary line:', JSON.stringify(status));
  await page.waitForTimeout(1200);
  const toast = await page.locator('[aria-label="Notifications"]').allInnerTexts();
  console.log('   toast:', JSON.stringify(toast));
  const want = 'Finished 2 of 2. 1 with problems (see the rows). Not copied: 1 already in sync, 1 with the drive folder already in use, 1 needs Update this PC, 1 needs Merge into this PC or Overwrite drive';
  check(status.some((s) => s === want), 'QA-221 run summary says what was not copied');
  check(toast.some((s) => s.includes('Not copied: 1 already in sync')), 'QA-221 toast carries the same "Not copied" text: ' + JSON.stringify(toast));
  const box = await page.locator('[aria-label="Notifications"] > *').first().boundingBox().catch(() => null);
  console.log('   toast box', JSON.stringify(box), 'viewport', width);
  check(!box || box.x + box.width <= width, 'toast stays inside the window');
  check(b.applies.length === 2 && b.applies.every((a) => !a.confirmRemoval && [FIX.never, FIX.pcNewer].includes(a.name)), 'only the two copyable projects were applied, and the drive-only deletion was not confirmed: ' + JSON.stringify(b.applies.map((a) => [a.name, a.confirmRemoval])));
  await toTop();
  await shot(`QA-221-after-bulk-summary-says-not-copied-${tag}`);
  console.log(failed.length ? `FAILED (${failed.length})` : 'ALL PASSED');
}

await b.finish();
