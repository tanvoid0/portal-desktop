// QA-350: a failed adoption of a drive-only repository must not leave `.git` behind. Same setup as
// QA-240.mjs (folder drive, harness over the working tree's portal-core).
//   CDP_PORT=9223 QA_DSHARNESS=... QA_DRIVE_WORK=... node .claude/qa/scripts/QA-350.mjs
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PC, bridge, finishedCopy, git } from './drive-sync-folder.mjs';

const b = await bridge();
const failed = [];
const check = (ok, what) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed.push(what);
};

/** A repository at `rel` that exists only in the drive copy; returns the path of its blob object. */
function driveOnlyRepo(copy, rel, { stash = false } = {}) {
  const dir = join(copy, rel);
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 't.txt'), 'tool content\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'tool');
  let blob = git(dir, 'rev-parse', 'HEAD:t.txt');
  if (stash) {
    writeFileSync(join(dir, 't.txt'), 'stashed work\n');
    blob = git(dir, 'hash-object', 't.txt');
    git(dir, 'stash', '-q');
  }
  return join(dir, '.git', 'objects', blob.slice(0, 2), blob.slice(2));
}

for (const [label, rel, stash] of [
  ['fails at the first fetch', 'tool', false],
  ['fails after objects arrived (stash blob missing)', 'tool', true],
  ['nested under folders this PC lacks', join('deep', 'er', 'tool'), false],
]) {
  console.log(`--- ${label}`);
  const copy = finishedCopy();
  const object = driveOnlyRepo(copy, rel, { stash });
  const hidden = `${object}.qa-hidden`;
  chmodSync(object, 0o666);
  renameSync(object, hidden);
  await b.load();
  let s = await b.look('before');
  const action = s.buttons.find((x) => /Update this PC|Merge into this PC/.test(x));
  check(!!action, `offers a pull (${action})`);
  if (!action) continue;
  await b.press(action);
  s = await b.look('after failed pull');
  check(!existsSync(join(PC, rel, '.git')), `no ${rel}/.git left on this PC`);
  console.log('  PC tree:', readdirSync(PC, { recursive: true }).filter((p) => !String(p).startsWith('.git')).join(', '));
  check(git(PC, 'rev-parse', '--abbrev-ref', 'HEAD') === 'main' && readFileSync(join(PC, 'a.txt'), 'utf8') === 'one\n', 'the project repository is as it was');
  await b.app.shot(`QA-350-after-failed-adopt-${stash ? 'stash' : rel.includes('deep') ? 'nested' : 'fetch'}`);

  // The failure persists: same state again, never "Cannot check the drive copy".
  await b.press(action);
  s = await b.look('after a second failed pull');
  check(!existsSync(join(PC, rel, '.git')) && !/Cannot check/.test(s.text) && s.buttons.includes(action), 'still no .git, still offers the pull');

  // The drive becomes readable again: a later pull must be able to adopt.
  renameSync(hidden, object);
  await b.load();
  s = await b.look('object back');
  const again = s.buttons.find((x) => /Update this PC|Merge into this PC/.test(x));
  if (again) {
    await b.press(again);
    s = await b.look('after second pull');
  }
  check(existsSync(join(PC, rel, '.git')) && git(join(PC, rel), 'log', '--oneline').includes('tool'), 'the next pull adopts the repository');
}

console.log('drive_sync_apply calls:', JSON.stringify(b.applies.map((a) => [a.direction, a.force])));
console.log(failed.length ? `FAILED (${failed.length}): ${failed.join('; ')}` : 'ALL PASSED');
await b.finish();
