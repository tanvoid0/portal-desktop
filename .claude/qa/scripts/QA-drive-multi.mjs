// Multi-project folder-drive fixtures for the External drive tab (QA-206, QA-221, QA-222, QA-372 verify).
// Like drive-sync-folder.mjs but with several "QA drive ..." projects sharing one folder drive, so one
// screen shows every row state. No real volume is read or written; the drive is a plain folder.
//   (from D:\projects\portal-desktop)
//   CDP_PORT=9223 QA_DSHARNESS=D:/build/qa-harness/target/debug/qa-harness.exe QA_DRIVE_WORK=D:/build/qa-fixtures/drive \
//     node .claude/qa/scripts/QA-drive-multi.mjs setup|prepare|cleanup
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DRIVE, WORK, git, manifestPath, run } from './drive-sync-folder.mjs';
import { open } from './app.mjs';

export const FIX = {
  never: 'QA drive a never copied',
  synced: 'QA drive b up to date',
  pcNewer: 'QA drive c pc newer',
  driveNewer: 'QA drive d drive newer',
  diverged: 'QA drive e diverged',
  unfinishedFile: 'QA drive f unfinished file',
  unfinishedTag: 'QA drive g unfinished tag',
  unfinishedOwn: 'QA drive h unfinished own',
  dirtyOnly: 'QA drive i uncommitted only',
  blocked: 'QA drive j folder in use',
  noGit: 'QA drive k not git',
  missing: 'QA drive l folder missing',
  nested: 'QA drive b up to date/inner tool',
};
export const pcOf = (name) => join(WORK, name);
export const NAMES = Object.values(FIX);

function repo(name, files = { 'a.txt': 'one\n' }) {
  const d = pcOf(name);
  rmSync(d, { recursive: true, force: true, maxRetries: 5 });
  mkdirSync(d, { recursive: true });
  git(d, 'init', '-q', '-b', 'main');
  for (const [f, c] of Object.entries(files)) writeFileSync(join(d, f), c);
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'one');
  return d;
}
const copy = (name) => {
  const r = run('toDrive', pcOf(name), DRIVE, name, 'false', 'false');
  if (r.err) throw new Error(`copy ${name}: ${r.err}`);
  return join(DRIVE, r.ok.status.driveFolder);
};
const commit = (d, f, c, msg) => {
  writeFileSync(join(d, f), c);
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', msg);
};
function unfinishedFor(name, writer) {
  const m = JSON.parse(readFileSync(manifestPath(), 'utf8'));
  const keys = Object.keys(m.projects).filter((k) => JSON.stringify(m.projects[k]).includes(name) || k.toLowerCase().includes(name.toLowerCase().replace(/ /g, ' ')));
  if (!keys.length) throw new Error(`no manifest entry for ${name}: ${Object.keys(m.projects).join(' ; ')}`);
  for (const k of keys) {
    m.projects[k].inProgress = true;
    if (writer) m.projects[k].writer = writer;
  }
  writeFileSync(manifestPath(), JSON.stringify(m));
}

/** Rebuilds every fixture's disk state from scratch. */
export function prepare() {
  rmSync(DRIVE, { recursive: true, force: true, maxRetries: 5 });
  mkdirSync(DRIVE, { recursive: true });
  repo(FIX.never);
  repo(FIX.synced);
  copy(FIX.synced);

  let pc = repo(FIX.pcNewer);
  const gitData = copy(FIX.pcNewer);
  // Git data that exists only on the drive: "Update drive" has to ask before it deletes it (QA-239).
  git(gitData, 'notes', 'add', '-m', 'qa note', 'HEAD');
  git(gitData, 'update-ref', 'refs/keep/wip', 'HEAD');
  git(gitData, 'remote', 'add', 'other', 'https://example.invalid/qa-drive.git');
  commit(pc, 'b.txt', 'two\n', 'two');
  writeFileSync(join(pc, 'c.txt'), 'uncommitted\n');

  pc = repo(FIX.driveNewer);
  let dc = copy(FIX.driveNewer);
  commit(dc, 'd.txt', 'drive\n', 'drive one');
  writeFileSync(join(dc, 'e.txt'), 'drive uncommitted\n');

  pc = repo(FIX.diverged);
  dc = copy(FIX.diverged);
  commit(pc, 'b.txt', 'pc side\n', 'pc two');
  writeFileSync(join(pc, 'c.txt'), 'pc uncommitted\n');
  commit(dc, 'd.txt', 'drive side\n', 'drive two');
  writeFileSync(join(dc, 'e.txt'), 'drive uncommitted\n');

  repo(FIX.unfinishedFile);
  dc = copy(FIX.unfinishedFile);
  writeFileSync(join(dc, 'a.txt'), 'edited on the drive\n');
  unfinishedFor(FIX.unfinishedFile, 'OTHER|x');

  repo(FIX.unfinishedTag);
  dc = copy(FIX.unfinishedTag);
  git(dc, 'tag', 'keep');
  unfinishedFor(FIX.unfinishedTag, 'OTHER|x');

  repo(FIX.unfinishedOwn);
  copy(FIX.unfinishedOwn);
  unfinishedFor(FIX.unfinishedOwn);

  pc = repo(FIX.dirtyOnly);
  copy(FIX.dirtyOnly);
  writeFileSync(join(pc, 'a.txt'), 'edited, not committed\n');

  pc = repo(FIX.blocked);
  const st = run('status', pc, DRIVE);
  const there = join(DRIVE, st.ok.driveFolder);
  mkdirSync(there, { recursive: true });
  writeFileSync(join(there, 'someone-elses.txt'), 'not portal\n');

  const ng = pcOf(FIX.noGit);
  rmSync(ng, { recursive: true, force: true, maxRetries: 5 });
  mkdirSync(ng, { recursive: true });
  writeFileSync(join(ng, 'notes.txt'), 'no git here\n');

  mkdirSync(pcOf(FIX.missing), { recursive: true });
  rmSync(pcOf(FIX.missing), { recursive: true, force: true, maxRetries: 5 });
}

if (process.argv[1]?.endsWith('QA-drive-multi.mjs')) {
  const mode = process.argv[2];
  const app = await open('projects');
  const call = (c, a) => app.page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [c, a]);
  const mine = async () => (await call('get_all_projects')).filter((p) => /^QA drive /.test(p.name));
  if (mode === 'setup') {
    mkdirSync(WORK, { recursive: true });
    for (const name of NAMES.filter((n) => !n.includes('/'))) mkdirSync(pcOf(name), { recursive: true });
    const have = new Set((await mine()).map((p) => p.name));
    for (const name of NAMES.filter((n) => !n.includes('/') && !have.has(n)))
      console.log('created', name, (await call('create_project', { name, path: pcOf(name).split(String.fromCharCode(92)).join('/') })).id);
    prepare();
    console.log('prepared');
  } else if (mode === 'prepare') {
    prepare();
    console.log('prepared');
  } else if (mode === 'cleanup') {
    for (const p of await mine()) console.log('delete project', p.id, p.name, await call('delete_project', { id: p.id }).then(() => 'ok', String));
    rmSync(WORK, { recursive: true, force: true, maxRetries: 5 });
    console.log('removed', WORK, existsSync(WORK) ? 'STILL THERE' : 'gone');
  }
  await app.done();
  process.exit(0);
}
