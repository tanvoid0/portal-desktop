// QA-240: after an unfinished copy at least one non-destructive action must work. See
// drive-sync-folder.mjs for the setup (folder drive, harness over the working tree's portal-core).
//   CDP_PORT=9223 QA_DSHARNESS=... QA_DRIVE_WORK=... node .claude/qa/scripts/QA-240.mjs
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PC, bridge, finishedCopy, git, unfinished } from './drive-sync-folder.mjs';

const b = await bridge();
const failed = [];
const check = (ok, what) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed.push(what);
};
const OTHER = 'OTHER|x';

console.log('1. another PC, identical files');
let copy = finishedCopy();
unfinished(OTHER);
await b.load();
let s = await b.look('before');
check(/Drive is behind/.test(s.text) && /did not finish \(started on OTHER\)/.test(s.text), 'reads "Drive is behind ... started on OTHER"');
check(s.buttons.join() === 'Update drive', 'offers Update drive');
await b.app.shot('QA-240-after-other-pc-identical-drive-behind');
await b.press('Update drive');
s = await b.look('after update');
check(/In sync/.test(s.text), 'Update drive finishes it');

console.log('2. another PC, a file edited in the drive copy');
copy = finishedCopy();
writeFileSync(join(copy, 'a.txt'), 'edited on the drive\n');
unfinished(OTHER);
await b.load();
s = await b.look('before');
check(/Diverged|PC is .*behind/.test(s.text) && s.buttons.some((x) => /Merge into this PC|Update this PC/.test(x)), 'offers a merge');
check(/Diverged/.test(s.text), 'row reads Diverged (as the Fix says)');
await b.app.shot('QA-240-after-other-pc-drive-edit');
await b.press(s.buttons.find((x) => /Merge into this PC|Update this PC/.test(x)));
s = await b.look('after merge');
check(readFileSync(join(PC, 'a.txt'), 'utf8').includes('edited on the drive'), 'merge brought the drive edit here');
if (s.buttons.includes('Update drive')) {
  await b.press('Update drive');
  s = await b.look('after update');
}
check(/In sync/.test(s.text), 'then the drive can be updated / is in sync');

console.log('3. another PC, a tag only on the drive');
copy = finishedCopy();
git(copy, 'tag', 'keep');
unfinished(OTHER);
await b.load();
s = await b.look('before');
check(/Diverged/.test(s.text) && /tags, notes, other refs or remotes/.test(s.text), 'Diverged with the tags/refs note');
await b.app.shot('QA-240-after-other-pc-drive-tag');
if (s.buttons.includes('Merge into this PC')) await b.press('Merge into this PC');
s = await b.look('after merge');
check(/OTHER/.test(s.text.split('Merge into this PC')[0]) && /Finish the copy on OTHER/.test(s.text), 'refusal names OTHER');
check(git(copy, 'tag') === 'keep', 'the tag is still on the drive');
await b.app.shot('QA-240-after-other-pc-drive-tag-merge-refused');

console.log('4. another PC, branch names a commit the drive does not hold');
copy = finishedCopy();
writeFileSync(join(copy, '.git', 'refs', 'heads', 'main'), '1111111111111111111111111111111111111111\n');
unfinished(OTHER);
const headBefore = git(PC, 'rev-parse', 'HEAD');
await b.load();
s = await b.look('before');
check(/Cannot check the drive copy/.test(s.text) && /Finish the copy on OTHER first/.test(s.text), 'Cannot check ... Finish the copy on OTHER first');
check(s.buttons.join() === 'Overwrite drive', 'only Overwrite drive offered');
check(git(PC, 'rev-parse', 'HEAD') === headBefore && git(PC, 'status', '--porcelain') === '', 'this PC unchanged');
await b.app.shot('QA-240-after-other-pc-dangling-ref');

console.log('5. the same shape on the PC that started it');
copy = finishedCopy();
writeFileSync(join(PC, 'b.txt'), 'two\n');
git(PC, 'add', '-A');
git(PC, 'commit', '-q', '-m', 'two');
const head = git(PC, 'rev-parse', 'HEAD');
writeFileSync(join(copy, '.git', 'refs', 'heads', 'main'), `${head}\n`);
unfinished();
await b.load();
s = await b.look('before');
check(/Drive is .*behind/.test(s.text) && s.buttons.join() === 'Update drive', 'Drive is behind, Update drive');
await b.press('Update drive');
s = await b.look('after update');
check(/In sync/.test(s.text), 'Update drive repairs it');
check(git(copy, 'log', '--oneline').split('\n').length === 2 && existsSync(join(copy, 'b.txt')), 'drive copy holds the commit and its file');

console.log('6. another PC, a branch only on the drive (Update drive must not remove it)');
copy = finishedCopy();
git(copy, 'branch', 'only-on-drive');
unfinished(OTHER);
await b.load();
s = await b.look('before');
check(/Diverged/.test(s.text) && !s.buttons.includes('Update drive'), 'held: Diverged, no Update drive');
check(git(copy, 'branch', '--list', 'only-on-drive') !== '', 'branch still there');

console.log('drive_sync_apply calls:', JSON.stringify(b.applies.map((a) => [a.direction, a.force])));
console.log(failed.length ? `FAILED (${failed.length}): ${failed.join('; ')}` : 'ALL PASSED');
await b.finish();
