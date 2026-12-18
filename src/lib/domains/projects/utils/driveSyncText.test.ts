import { describe, expect, it } from 'vitest';
import type { DriveProjectStatus } from '../generated/DriveProjectStatus';
import {
  actionHint,
  copiedLine,
  dropRepeated,
  shortSize,
  describeDetails,
  describeState,
  destinationLine,
  driveCopyHint,
  drivePath,
  isCopyable,
  blockedLine,
  skipReason,
  summarizeSelection,
  type DriveRow,
} from './driveSyncText';

const status = (over: Partial<DriveProjectStatus> = {}): DriveProjectStatus => ({
  state: 'inSync',
  driveFolder: 'projects/app',
  syncedAt: null,
  localAhead: 0,
  driveAhead: 0,
  branches: [],
  localDirty: 0,
  driveDirty: 0,
  localOnlyFiles: 0,
  driveOnlyFiles: 0,
  coveredBy: null,
  note: null,
  folderOccupied: null,
  finishOn: null,
  ...over,
});
const row = (over: Partial<DriveProjectStatus> = {}): DriveRow => ({ status: status(over) });

describe('drivePath (QA-206)', () => {
  it('joins the drive root and the folder with the root separator', () => {
    expect(drivePath('E:\\', 'projects/app')).toBe('E:\\projects\\app');
    expect(drivePath('E:', 'projects/app')).toBe('E:\\projects\\app');
    expect(drivePath('/media/usb/', 'home/me/app')).toBe('/media/usb/home/me/app');
    expect(drivePath('/', 'home/me/app')).toBe('/home/me/app');
  });

  it('says nothing when the backend gave no folder', () => {
    expect(drivePath('E:\\', null)).toBeNull();
    expect(drivePath('E:\\', '')).toBeNull();
  });
});

describe('destinationLine (QA-206)', () => {
  it('says where a project not on the drive will go, and where a copied one is', () => {
    expect(destinationLine(status({ state: 'notOnDrive' }), 'E:\\p\\a')).toBe(
      'Will be copied to E:\\p\\a'
    );
    expect(destinationLine(status({ state: 'inSync' }), 'E:\\p\\a')).toBe('Drive copy: E:\\p\\a');
    expect(destinationLine(status(), null)).toBeNull();
  });

  it('says Move or rename only for a folder Portal did not create (QA-206)', () => {
    const taken = status({ state: 'notOnDrive', folderOccupied: 'notPortals' });
    const line = destinationLine(taken, 'E:\\p\\a');
    expect(line).toBe(
      'Cannot copy: E:\\p\\a already exists on the drive and Portal did not create it. Move or rename it first.'
    );
    expect(line).not.toMatch(/Will be copied/);
    expect(destinationLine(taken, null)).toMatch(/^Cannot copy: its folder already exists/);
  });

  it("never advises moving a folder that is part of another project's copy", () => {
    const holds = status({ state: 'notOnDrive', folderOccupied: 'holdsChanges' });
    const line = destinationLine(holds, 'E:\\p\\a');
    expect(line).toBe(
      "Cannot copy: E:\\p\\a is part of another project's drive copy, which has changes this PC lacks. Bring those changes to this PC first (Update this PC on that project), then copy."
    );
    expect(line).not.toMatch(/Move|rename/);
  });

  it('says a folder that could not be checked is unknown, and to refresh', () => {
    const line = destinationLine(
      status({ state: 'notOnDrive', folderOccupied: 'unchecked' }),
      'E:\\p\\a'
    );
    expect(line).toBe(
      'Cannot copy: E:\\p\\a could not be checked on the drive (see the note). Refresh to try again.'
    );
  });
});

describe('copiedLine (QA-206)', () => {
  it('names the folder and the direction', () => {
    expect(copiedLine('toDrive', 7, '11.8 MB', 'E:\\p\\a')).toBe(
      'Copied 7 files (11.8 MB) to E:\\p\\a'
    );
    expect(copiedLine('toLocal', 1, '2 KB', 'E:\\p\\a')).toBe(
      'Copied 1 file (2 KB) from E:\\p\\a to this PC'
    );
    expect(copiedLine('toDrive', 0, '0 B', null)).toBe('Copied 0 files (0 B)');
    expect(copiedLine('toLocal', 2, '1 KB', null)).toBe('Copied 2 files (1 KB) to this PC');
  });
});

describe('describeState diverged (QA-372)', () => {
  it('names both sides when both hold something', () => {
    const s = status({ state: 'diverged', localAhead: 1, driveAhead: 2, driveOnlyFiles: 4 });
    expect(describeState(s)).toBe(
      'Diverged: PC has 1 commit the drive lacks, drive has 2 commits and 4 files the PC lacks'
    );
  });

  it('does not claim changes on this PC when it has none', () => {
    const oneFile = status({ state: 'diverged', driveOnlyFiles: 1 });
    expect(describeState(oneFile)).toBe('Diverged: drive has 1 file the PC lacks');
    // Only a tag or branch on the drive: no counts on either side.
    const refOnly = status({ state: 'diverged' });
    expect(describeState(refOnly)).toBe('Diverged: drive has changes the PC lacks');
    expect(describeState(oneFile)).not.toMatch(/PC has/);
    expect(describeState(refOnly)).not.toMatch(/PC has/);
  });

  it('still says the drive holds something when only this PC has counts', () => {
    const s = status({ state: 'diverged', localOnlyFiles: 2 });
    expect(describeState(s)).toBe(
      'Diverged: PC has 2 files the drive lacks, drive has changes the PC lacks'
    );
  });
});

describe('describeDetails uncommitted files (QA-222)', () => {
  it('says which side holds the uncommitted files', () => {
    const s = status({ state: 'driveBehind', localAhead: 3, localOnlyFiles: 2, localDirty: 1 });
    expect(describeDetails(s)).toBe(
      'Drive is 3 commits and 2 files behind · 1 uncommitted file on this PC'
    );
  });

  it('names the drive side too when this PC is to be updated from it', () => {
    const s = status({ state: 'localBehind', driveAhead: 1, localDirty: 2, driveDirty: 3 });
    expect(describeDetails(s)).toBe(
      'PC is 1 commit behind · 2 uncommitted files on this PC · 3 uncommitted files on the drive'
    );
  });

  it('leaves out drive-side files when this PC is not being updated from them', () => {
    expect(describeDetails(status({ state: 'driveBehind', driveDirty: 3 }))).toBe(
      'Drive is behind'
    );
  });

  it('ends with the backend note', () => {
    expect(
      describeDetails(status({ state: 'driveBehind', note: 'The last copy did not finish' }))
    ).toBe('Drive is behind · The last copy did not finish');
  });
});

describe('actionHint (QA-222)', () => {
  it('says what changes and what is left alone for each button', () => {
    expect(actionHint('copy', 'E:\\p\\a')).toMatch(
      /to E:\\p\\a.*plain text.*This PC is not changed/
    );
    expect(actionHint('updateDrive', 'E:\\p\\a')).toMatch(/E:\\p\\a.*This PC is not changed/);
    expect(actionHint('updatePc', null)).toMatch(
      /uncommitted ones too.*Recycle Bin.*drive copy is not changed/
    );
    expect(actionHint('mergePc', null)).toMatch(
      /merged.*by hand.*conflict.*drive copy is not changed/
    );
    expect(actionHint('overwrite', 'E:\\p\\a')).toMatch(
      /Replaces E:\\p\\a.*only on the drive are permanently deleted/
    );
  });

  it('gives Update this PC and Merge into this PC their own descriptions', () => {
    expect(actionHint('updatePc', null)).not.toBe(actionHint('mergePc', null));
  });

  it('gives the Copy to drive button the refusal instead of a promise it would break', () => {
    const copy = (folderOccupied: DriveProjectStatus['folderOccupied']) =>
      driveCopyHint(status({ state: 'notOnDrive', folderOccupied }), 'E:\\p\\a');
    expect(copy(null)).toMatch(/^Copies this project to E:\\p\\a/);
    expect(copy('notPortals')).toMatch(/^Cannot copy: .*Move or rename it first\.$/);
    expect(copy('holdsChanges')).toMatch(/Update this PC on that project/);
    expect(copy('holdsChanges')).not.toMatch(/Move or rename/);
    // Update drive is not a copy into a taken folder.
    expect(driveCopyHint(status({ state: 'driveBehind' }), 'E:\\p\\a')).toMatch(
      /^Copies what changed on this PC to E:\\p\\a/
    );
  });

  it('says what leaves this PC for the Recycle Bin and what git removes', () => {
    const hint = actionHint('updatePc', null);
    expect(hint).toMatch(/moved to the Recycle Bin, or removed by the incoming commit/);
    expect(hint).toMatch(/local file that is replaced goes to the Recycle Bin unless git has/);
  });

  it('merges only the checked-out branch and lists the rest', () => {
    const hint = actionHint('mergePc', null);
    expect(hint).toMatch(/checked-out branch, commits made on both sides are merged/);
    expect(hint).toMatch(/other branches that diverged are listed to merge by hand/);
    expect(hint).toMatch(/would overwrite files git does not track here/);
    expect(hint).toMatch(/uncommitted changes to tracked files here/);
  });

  it('falls back to "the drive copy" when the folder is not known', () => {
    expect(actionHint('overwrite', null)).toMatch(/^Replaces the drive copy with/);
  });
});

describe('summarizeSelection (QA-221)', () => {
  it('explains a selection of which nothing can be copied', () => {
    const picked = [row({ state: 'inSync' }), row({ state: 'localBehind', driveAhead: 1 })];
    expect(summarizeSelection(picked)).toEqual({
      copyable: 0,
      skipped: '1 already in sync, 1 needs Update this PC',
      text: '0 of 2 can be copied: 1 already in sync, 1 needs Update this PC',
    });
  });

  it('counts what is copied and lists the rest by reason', () => {
    const picked = [
      row({ state: 'notOnDrive' }),
      row({ state: 'driveBehind', localAhead: 1 }),
      row({ state: 'diverged', driveOnlyFiles: 1 }),
      row({ state: 'diverged', driveOnlyFiles: 2 }),
      row({ state: 'diverged', finishOn: 'OTHER-PC' }),
      row({ state: 'notOnDrive', folderOccupied: 'holdsChanges' }),
      row({ state: 'notOnDrive', folderOccupied: 'unchecked' }),
      row({ state: 'localBehind', driveAhead: 1 }),
      row({ state: 'covered', coveredBy: 'mono' }),
      row({ state: 'unsupported' }),
      row({ state: 'missing' }),
      row({ state: 'error' }),
      { error: 'Status failed' },
      {},
    ];
    const { copyable, skipped, text } = summarizeSelection(picked);
    expect(copyable).toBe(2);
    expect(skipped).toBe(
      [
        "1 included in another project's copy",
        '1 with the drive folder already in use',
        '1 needs Update this PC',
        '2 need Merge into this PC or Overwrite drive',
        '1 needs finishing on the PC that started the copy',
        '1 not supported',
        '1 with the folder missing on this PC',
        '3 cannot be checked',
        '1 still checking',
      ].join(', ')
    );
    expect(text).toBe(`2 of 14 can be copied: ${skipped}`);
  });

  it('has no list when everything selected is copied, and no text when nothing is', () => {
    expect(summarizeSelection([row({ state: 'notOnDrive' })]).text).toBe('1 of 1 can be copied');
    expect(summarizeSelection([])).toEqual({ copyable: 0, skipped: '', text: '' });
  });

  it('does not count a project whose drive folder is already in use as copyable', () => {
    const blocked = row({ state: 'notOnDrive', folderOccupied: 'notPortals' });
    expect(isCopyable(blocked)).toBe(false);
    expect(summarizeSelection([row({ state: 'notOnDrive' }), blocked])).toMatchObject({
      copyable: 1,
      text: '1 of 2 can be copied: 1 with the drive folder already in use',
    });
  });

  it('agrees with isCopyable', () => {
    const rows = [
      row({ state: 'notOnDrive' }),
      row({ state: 'notOnDrive', folderOccupied: 'notPortals' }),
      row({ state: 'inSync' }),
      {},
    ];
    expect(rows.filter(isCopyable).length).toBe(summarizeSelection(rows).copyable);
  });
});

describe('skipReason (QA-221)', () => {
  it('gives a reason for a project the bulk copy skips', () => {
    expect(skipReason(row({ state: 'inSync' }))).toBe('already in sync');
    expect(skipReason(row({ state: 'localBehind' }))).toMatch(/Update this PC/);
    expect(skipReason(row({ state: 'diverged' }))).toMatch(
      /Merge into this PC, or Overwrite drive/
    );
    expect(skipReason(row({ state: 'covered', coveredBy: 'mono' }))).toMatch(/included in mono/);
    expect(skipReason(row({ state: 'unsupported', note: 'Linked worktree' }))).toBe(
      'Linked worktree'
    );
    expect(skipReason(row({ state: 'missing' }))).toMatch(/missing on this PC/);
  });

  it('gives the reason and the way out once: the destination line has them, this only says skipped', () => {
    for (const folderOccupied of ['notPortals', 'holdsChanges'] as const) {
      const status = { state: 'notOnDrive' as const, folderOccupied };
      const r = row(status);
      const why = skipReason(r);
      expect(why).toMatch(/blocked, see above/);
      const lines = [blockedLine('Q:\\x', folderOccupied), why].join(' ');
      const advice =
        folderOccupied === 'notPortals' ? /Move or rename it first/g : /Bring those changes/g;
      expect(lines.match(advice)).toHaveLength(1);
    }
  });

  it('leaves a folder that could not be checked to the row note', () => {
    expect(skipReason(row({ state: 'notOnDrive', folderOccupied: 'unchecked' }))).toBeNull();
  });

  it('points to the other PC when its unfinished copy holds what this PC lacks', () => {
    const why = skipReason(row({ state: 'diverged', finishOn: 'OTHER-PC' }));
    expect(why).toMatch(/started on OTHER-PC/);
    expect(why).toMatch(/Finish the copy there \("Update drive"\), or use Overwrite drive/);
    expect(why).not.toMatch(/Use Merge into this PC/);
    // Without another PC to finish it, merging is still the way.
    expect(skipReason(row({ state: 'diverged' }))).toMatch(/Use Merge into this PC/);
  });

  it('is silent for rows that are copied or already show their own reason', () => {
    expect(skipReason(row({ state: 'notOnDrive' }))).toBeNull();
    expect(skipReason(row({ state: 'driveBehind' }))).toBeNull();
    expect(skipReason(row({ state: 'error' }))).toBeNull();
    expect(skipReason({ error: 'Status failed' })).toBeNull();
    expect(skipReason({})).toBeNull();
  });
});

describe('QA-378 copy', () => {
  it('says B, not Bytes', () => {
    expect(shortSize('24 Bytes')).toBe('24 B');
    expect(shortSize('26.3 KB')).toBe('26.3 KB');
  });
  it('drops an outcome line the row already shows', () => {
    const shown = 'Cannot be set up here (a .git is already there). Move it off the drive copy.';
    const lines = [
      'tool: Cannot be set up here (a .git is already there). Move it off the drive copy.',
      'other failure',
    ];
    expect(dropRepeated(lines, shown)).toEqual(['other failure']);
  });
});
