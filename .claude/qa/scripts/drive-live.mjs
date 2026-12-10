// Live drive-sync checks (QA-351, QA-239) through the real External drive tab, with a PLAIN FOLDER as the drive.
// The app's drive_sync_* IPC calls are answered by the harness exe (portal-core drive_sync of D:\build\qa-wt, f192de15),
// exactly as .claude/qa/scripts/drive-sync-folder.mjs does for QA-240. No real volume is listed, read or written.
//   (from D:\projects\portal-desktop)
//   CDP_PORT=9223 QA_DSHARNESS=D:/build/qa-harness/target/debug/qa-harness.exe QA_DRIVE_WORK=D:/build/qa-fixtures/drive node <this file> 351|239|setup|cleanup
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PC, DRIVE, WORK, bridge, finishedCopy, git } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/drive-sync-folder.mjs';
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const mode = process.argv[2];
const failed = [];
const check = (ok, what) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed.push(what);
};
const gitOut = (cwd, ...a) => {
  try {
    return git(cwd, ...a);
  } catch (e) {
    return `ERR ${String(e.stderr ?? e.message).trim().split('\n')[0]}`;
  }
};

if (mode === 'setup' || mode === 'cleanup') {
  const app = await open('projects');
  const call = (c, a) => app.page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [c, a]);
  const mine = (await call('get_all_projects')).find((p) => p.name === 'QA drive');
  if (mode === 'setup') {
    mkdirSync(PC, { recursive: true });
    if (!mine) console.log('created project', (await call('create_project', { name: 'QA drive', path: PC.replace(/\\/g, '/') })).id);
    else console.log('project exists', mine.id);
  } else {
    if (mine) console.log('delete project', mine.id, await call('delete_project', { id: mine.id }).then(() => 'ok', String));
    rmSync(WORK, { recursive: true, force: true, maxRetries: 5 });
    console.log('removed', WORK, existsSync(WORK) ? 'STILL THERE' : 'gone');
  }
  await app.done();
  process.exit(0);
}

const b = await bridge();
const { page } = b;
const dialog = () => page.getByRole('alertdialog').or(page.getByRole('dialog')).first();
const rowButtons = async () => (await b.row().locator('button:not([role="checkbox"])').allInnerTexts()).map((s) => s.trim());

/** git init a nested folder `name` inside `base`, with uncommitted files (no commit). */
function nestedRepo(base, name, { commit = false } = {}) {
  const d = join(base, name);
  mkdirSync(d, { recursive: true });
  git(d, 'init', '-q', '-b', 'main');
  writeFileSync(join(d, 't.txt'), 'tool file\n');
  if (commit) {
    git(d, 'add', '-A');
    git(d, 'commit', '-q', '-m', 'tool one');
  }
  return d;
}

if (mode === '351') {
  console.log('A. drive-only repository without commits (git init + uncommitted file on the drive copy)');
  let copy = finishedCopy();
  nestedRepo(copy, 'tool');
  await b.load();
  let s = await b.look('before');
  if (!process.env.QA_NOSHOT_A) await b.app.shot('QA-351-after-drive-only-repo-card-before-update');
  check(!s.buttons.includes('Update drive'), '"Update drive" is not offered while the repository has not arrived');
  check(s.buttons.includes('Update this PC') || s.buttons.some((x) => /this PC/.test(x)), 'offers an update of this PC');
  const pullBtn = s.buttons.find((x) => /this PC/.test(x));
  if (pullBtn) await b.press(pullBtn);
  s = await b.look('after Update this PC');
  if (!process.env.QA_NOSHOT_A) await b.app.shot('QA-351-after-drive-only-repo-arrived');
  const tool = join(PC, 'tool');
  check(existsSync(join(tool, 't.txt')), 'tool/t.txt arrived on this PC');
  check(existsSync(join(tool, '.git')), 'tool/.git arrived (it is a repository, not plain files)');
  check(gitOut(tool, 'rev-parse', '--is-inside-work-tree') === 'true', 'git recognises tool/ as a work tree');
  check(/In sync/.test(s.text), 'card reads In sync after the update');
  console.log('  status porcelain in tool/:', JSON.stringify(gitOut(tool, 'status', '--porcelain')));

  console.log('B. a later "Update drive" must not remove the drive copy\'s tool/.git');
  writeFileSync(join(PC, 'a.txt'), 'one\nchanged on the PC\n');
  git(PC, 'add', 'a.txt');
  git(PC, 'commit', '-q', '-m', 'two');
  await b.load();
  s = await b.look('before update drive');
  check(s.buttons.includes('Update drive'), 'Update drive offered after a change on this PC');
  await b.press('Update drive');
  s = await b.look('after update drive');
  await b.app.shot('QA-351-after-update-drive-keeps-git');
  check(existsSync(join(copy, 'tool', '.git')), "drive copy's tool/.git is still there after Update drive");
  check(/In sync/.test(s.text), 'card reads In sync');
  check(gitOut(copy, 'log', '--oneline').split('\n').length === 2, 'drive copy of the root repo holds the new commit');

  console.log('C. control: drive-only repository WITH a commit');
  copy = finishedCopy();
  rmSync(join(PC, 'tool'), { recursive: true, force: true });
  nestedRepo(copy, 'tool', { commit: true });
  await b.load();
  s = await b.look('before');
  const pull2 = s.buttons.find((x) => /this PC/.test(x));
  if (pull2) await b.press(pull2);
  s = await b.look('after Update this PC');
  check(existsSync(join(PC, 'tool', '.git')) && gitOut(join(PC, 'tool'), 'log', '--oneline').split('\n').length === 1, 'repository with its commit arrived');

  console.log('D. a repository that cannot be set up here: a .git folder that is not a repository is in the way');
  copy = finishedCopy();
  mkdirSync(join(PC, 'tool', '.git'), { recursive: true }); // empty .git folder on this PC, not a repository
  writeFileSync(join(PC, 'tool', 'local.txt'), 'only here\n');
  nestedRepo(copy, 'tool');
  await b.load();
  s = await b.look('before');
  await b.app.shot('QA-351-after-repo-cannot-be-set-up-card');
  const pull3 = s.buttons.find((x) => /this PC/.test(x));
  if (pull3) await b.press(pull3);
  s = await b.look('after Update this PC (expected: names the repository and cause)');
  await b.app.shot('QA-351-after-repo-cannot-be-set-up-refusal');
  check(/tool/.test(s.text), 'the note names the repository (tool)');
  check(!s.buttons.includes('Update drive') || /refus|first|this PC/i.test(s.text), '"Update drive" is still not offered / refused');
  if (s.buttons.includes('Update drive')) {
    await b.press('Update drive');
    s = await b.look('after Update drive attempt');
  }
  check(existsSync(join(copy, 'tool', '.git')), "drive copy's tool/.git survives the refused update");
}

if (mode === '351e') {
  console.log('E. drive-only EMPTY repository (git init, no files, no commits): what does the card read, does it arrive');
  const copy = finishedCopy();
  mkdirSync(join(copy, 'emptytool'), { recursive: true });
  git(join(copy, 'emptytool'), 'init', '-q', '-b', 'main');
  await b.load();
  await page.waitForTimeout(6000);
  let s = await b.look('before');
  await b.app.shot('QA-351-after-empty-drive-only-repo-card');
  check(!s.buttons.includes('Update drive'), '"Update drive" not offered');
  const pull = s.buttons.find((x) => /this PC/.test(x));
  check(!!pull, 'an Update this PC button is offered');
  if (pull) await b.press(pull);
  await page.waitForTimeout(3000);
  s = await b.look('after Update this PC');
  check(existsSync(join(PC, 'emptytool', '.git')), 'emptytool/.git arrived');
  check(gitOut(join(PC, 'emptytool'), 'rev-parse', '--is-inside-work-tree') === 'true', 'emptytool is a work tree');
  writeFileSync(join(PC, 'a.txt'), 'one changed');
  git(PC, 'add', 'a.txt');
  git(PC, 'commit', '-q', '-m', 'two');
  await b.load();
  await page.waitForTimeout(6000);
  s = await b.look('before update drive');
  if (s.buttons.includes('Update drive')) await b.press('Update drive');
  s = await b.look('after update drive');
  check(existsSync(join(copy, 'emptytool', '.git')), "drive copy's emptytool/.git survives Update drive");
}

if (mode === '239') {
  console.log('1. notes, a custom ref and a remote exist only on the drive copy');
  const copy = finishedCopy();
  git(copy, 'notes', 'add', '-m', 'qa note', 'HEAD');
  git(copy, 'update-ref', 'refs/keep/wip', 'HEAD');
  git(copy, 'remote', 'add', 'other', 'https://example.invalid/qa239.git');
  const driveGit = () => ({
    notes: gitOut(copy, 'notes', 'list'),
    ref: gitOut(copy, 'show-ref', '--verify', 'refs/keep/wip'),
    remote: gitOut(copy, 'remote'),
  });
  const kept = () => {
    const g = driveGit();
    return g.notes !== '' && !g.notes.startsWith('ERR') && !g.ref.startsWith('ERR') && g.remote.split('\n').includes('other');
  };
  check(kept(), 'fixture: note, ref and remote exist on the drive copy');
  writeFileSync(join(PC, 'a.txt'), 'one\nchanged on the PC\n');
  git(PC, 'add', '-A');
  git(PC, 'commit', '-q', '-m', 'two');
  await b.load();
  let s = await b.look('before');
  await b.app.shot('QA-239-after-drive-card-before-update');
  check(s.buttons.includes('Update drive'), 'Update drive offered');

  console.log('2. press Update drive -> expect a confirm dialog listing what goes; Cancel keeps everything');
  await b.row().getByRole('button', { name: 'Update drive', exact: true }).click();
  await dialog().waitFor({ timeout: 15000 });
  const text = (await dialog().innerText()).replace(/\n+/g, ' | ');
  console.log('  dialog:', text);
  await b.app.shot('QA-239-after-confirm-dialog-lists-drive-only-git-data');
  check(/ref refs\/keep\/wip/.test(text), 'dialog lists "ref refs/keep/wip"');
  check(/note refs\/notes\/commits/.test(text), 'dialog lists "note refs/notes/commits"');
  check(/remote other/.test(text), 'dialog lists "remote other"');
  check(/Update and delete/.test(text) && /Cancel/.test(text), 'dialog has "Update and delete" and "Cancel"');
  check(kept(), 'nothing deleted while the dialog is open');
  await dialog().getByRole('button', { name: 'Cancel' }).click();
  await page.waitForTimeout(2500);
  s = await b.look('after Cancel');
  await b.app.shot('QA-239-after-cancel-not-updated-row');
  check(/Not updated/.test(s.text), 'row says "Not updated" and lists the items');
  check(/refs\/keep\/wip/.test(s.text) && /remote other/.test(s.text), 'row lists the items that would go');
  check(kept(), 'after Cancel the drive still holds the note, the ref and the remote');
  check(gitOut(copy, 'log', '--oneline').split('\n').length === 1, 'drive was not updated (still 1 commit)');
  console.log('  drive_sync_apply calls so far:', JSON.stringify(b.applies.map((a) => [a.direction, a.force, a.confirmRemoval])));

  console.log('3. press again and confirm -> the three go, the drive is updated');
  await b.row().getByRole('button', { name: 'Update drive', exact: true }).click();
  await dialog().waitFor({ timeout: 15000 });
  await dialog().getByRole('button', { name: 'Update and delete' }).click();
  await page.waitForTimeout(4000);
  s = await b.look('after Update and delete');
  await b.app.shot('QA-239-after-confirmed-update-in-sync');
  const g = driveGit();
  check(g.notes === '' || g.notes.startsWith('ERR') || !g.notes.trim(), 'note gone after confirming');
  check(g.ref.startsWith('ERR'), 'ref gone after confirming');
  check(!g.remote.split('\n').includes('other'), 'remote gone after confirming');
  check(/In sync/.test(s.text), 'card reads In sync');
  console.log('  drive_sync_apply calls:', JSON.stringify(b.applies.map((a) => [a.direction, a.force, a.confirmRemoval])));
}

console.log(failed.length ? `FAILED (${failed.length}): ${failed.join('; ')}` : 'ALL PASSED');
await b.finish();
