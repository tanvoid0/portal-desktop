// A finished copy, then one tracked file edited on the drive copy only. This PC untouched. What does status say?
//   QA_DSHARNESS=... QA_DRIVE_WORK=... node .claude/qa/scripts/QA-drive-edit-on-drive-only.mjs
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { PC, finishedCopy, git, run, DRIVE } from './drive-sync-folder.mjs';
const copy = finishedCopy();
console.log('clean PC:', JSON.stringify(git(PC, 'status', '--porcelain')), '| in sync:', run('status', PC, DRIVE).ok.state);
writeFileSync(join(copy, 'a.txt'), 'edited on the drive only\n');
const s = run('status', PC, DRIVE).ok;
console.log('after editing a.txt on the drive only:', JSON.stringify({ state: s.state, localAhead: s.localAhead, localOnlyFiles: s.localOnlyFiles, driveAhead: s.driveAhead, driveOnlyFiles: s.driveOnlyFiles, localDirty: s.localDirty, driveDirty: s.driveDirty, note: s.note }));
console.log('PC git status still:', JSON.stringify(git(PC, 'status', '--porcelain')));
// and a NEW file on the drive only, for comparison
finishedCopy();
writeFileSync(join(join(DRIVE, run('status', PC, DRIVE).ok.driveFolder), 'new-on-drive.txt'), 'x\n');
const n = run('status', PC, DRIVE).ok;
console.log('after a NEW file on the drive only:', JSON.stringify({ state: n.state, localOnlyFiles: n.localOnlyFiles, driveOnlyFiles: n.driveOnlyFiles, driveDirty: n.driveDirty }));
