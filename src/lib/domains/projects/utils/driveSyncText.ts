// Wording for the External drive tab: where a project goes on the drive, what a row's state
// means, what each button does before it is pressed, and why a selected project is skipped.
import type { DriveProjectStatus } from '../generated/DriveProjectStatus';
import type { DriveSyncDirection } from '../generated/DriveSyncDirection';
import type { FolderOccupied } from '../generated/FolderOccupied';

/** A project as the list holds it: status not loaded yet, failed to load, or loaded. */
export interface DriveRow {
  status?: DriveProjectStatus;
  error?: string | null;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ── Where it goes ────────────────────────────────────────────────────────────

/**
 * The folder a project has (or will have) on the drive, as a path the user can find:
 * the drive root plus `folder`, which the backend reports with `/` and no root.
 */
export function drivePath(mount: string, folder: string | null | undefined): string | null {
  if (!folder) return null;
  const sep = mount.includes('\\') || /^[A-Za-z]:/.test(mount) ? '\\' : '/';
  const root = mount.replace(/[\\/]+$/, '');
  return [root, ...folder.split('/').filter(Boolean)].join(sep);
}

/** " at E:\projects\app", or nothing when the folder is not known. */
export const atPath = (dest: string | null) => (dest ? ` at ${dest}` : '');

/**
 * Said instead of "Will be copied to" when the backend refuses to write to the drive folder,
 * with the way out for that kind of refusal. Moving the folder is only right when Portal did
 * not create it: a folder inside another project's copy that holds changes has to get them
 * to this PC first, or moving it takes files out of that copy.
 */
export function blockedLine(dest: string | null, kind: FolderOccupied): string {
  const folder = dest ?? 'its folder';
  switch (kind) {
    case 'notPortals':
      return `Cannot copy: ${folder} already exists on the drive and Portal did not create it. Move or rename it first.`;
    case 'holdsChanges':
      return `Cannot copy: ${folder} is part of another project's drive copy, which has changes this PC lacks. Bring those changes to this PC first (Update this PC on that project), then copy.`;
    case 'unchecked':
      return `Cannot copy: ${folder} could not be checked on the drive (see the note). Refresh to try again.`;
  }
}

/** The row's destination line. A project not on the drive yet says where it will go. */
export function destinationLine(s: DriveProjectStatus, dest: string | null): string | null {
  if (s.state === 'notOnDrive' && s.folderOccupied) return blockedLine(dest, s.folderOccupied);
  if (!dest) return null;
  return s.state === 'notOnDrive' ? `Will be copied to ${dest}` : `Drive copy: ${dest}`;
}

/** A size for a sentence: `formatFileSize` says "Bytes", a result line says "B". */
export function shortSize(formatted: string): string {
  return formatted.replace(/ Bytes$/, ' B');
}

/** The result line after a copy, naming the folder it went to or came from. */
export function copiedLine(
  direction: DriveSyncDirection,
  files: number,
  size: string,
  dest: string | null
): string {
  const copied = `Copied ${plural(files, 'file')} (${size})`;
  if (direction === 'toDrive') return dest ? `${copied} to ${dest}` : copied;
  return dest ? `${copied} from ${dest} to this PC` : `${copied} to this PC`;
}

// ── What a row says ──────────────────────────────────────────────────────────

/** "3 commits and 2 files " (trailing space), or nothing. */
function amount(commits: number, files: number): string {
  const parts = [
    commits ? plural(commits, 'commit') : '',
    files ? plural(files, 'file') : '',
  ].filter(Boolean);
  return parts.length ? `${parts.join(' and ')} ` : '';
}

export function describeState(s: DriveProjectStatus): string {
  const pc = amount(s.localAhead, s.localOnlyFiles);
  const dr = amount(s.driveAhead, s.driveOnlyFiles);
  switch (s.state) {
    case 'notOnDrive':
      return 'Not on drive';
    case 'inSync':
      return 'In sync';
    case 'driveBehind':
      return `Drive is ${pc}behind`;
    case 'localBehind':
      return `PC is ${dr}behind`;
    case 'diverged':
      // An unfinished copy can leave the drive holding a file, tag or branch while this PC
      // has nothing the drive lacks. Naming this PC's side then would push toward
      // "Overwrite drive", which deletes the drive's work (QA-372).
      return pc
        ? `Diverged: PC has ${pc}the drive lacks, drive has ${dr || 'changes '}the PC lacks`
        : `Diverged: drive has ${dr || 'changes '}the PC lacks`;
    case 'covered':
      return `Included in ${s.coveredBy}`;
    case 'unsupported':
      return 'Not supported';
    case 'missing':
      return 'Folder missing on this PC';
    case 'error':
      return 'Cannot check the drive copy';
  }
}

/** The state, then which side holds uncommitted files, then the backend's note. */
export function describeDetails(s: DriveProjectStatus): string {
  const unpulled = s.state === 'localBehind' || s.state === 'diverged';
  return [
    describeState(s),
    s.localDirty ? `${plural(s.localDirty, 'uncommitted file')} on this PC` : '',
    unpulled && s.driveDirty ? `${plural(s.driveDirty, 'uncommitted file')} on the drive` : '',
    // The blocked row already says why in its destination line (QA-391).
    s.state === 'notOnDrive' && s.folderOccupied === 'notPortals' ? '' : (s.note ?? ''),
  ]
    .filter(Boolean)
    .join(' · ');
}

// ── What a button does ───────────────────────────────────────────────────────

export type DriveAction = 'copy' | 'updateDrive' | 'updatePc' | 'mergePc' | 'overwrite';

/** The consequence of a row button, said before the click: what changes, what is left alone. */
export function actionHint(action: DriveAction, dest: string | null): string {
  const there = dest ?? 'the drive copy';
  switch (action) {
    case 'copy':
      return `Copies this project to ${there}, including .env and other ignored files in plain text. Build folders are skipped. This PC is not changed.`;
    case 'updateDrive':
      return `Copies what changed on this PC to ${there} and removes from it what you deleted here. This PC is not changed.`;
    case 'updatePc':
      return 'Brings what the drive has and this PC lacks onto this PC: new commits, and changed or new files, uncommitted ones too. A file you also changed here is left alone and listed. A file deleted on the drive is moved to the Recycle Bin, or removed by the incoming commit; a local file that is replaced goes to the Recycle Bin unless git has its version. The drive copy is not changed.';
    case 'mergePc':
      return 'Like Update this PC. On the checked-out branch, commits made on both sides are merged; other branches that diverged are listed to merge by hand. A merge is skipped, and listed, if it would conflict, would overwrite files git does not track here, or finds uncommitted changes to tracked files here. The drive copy is not changed.';
    case 'overwrite':
      return `Replaces ${there} with this PC's copy. Commits and edits that exist only on the drive are permanently deleted. This PC is not changed.`;
  }
}

/** The tooltip of a row's Copy to drive / Update drive button: what it does, or why it cannot. */
export function driveCopyHint(s: DriveProjectStatus, dest: string | null): string {
  if (s.state === 'notOnDrive' && s.folderOccupied) return blockedLine(dest, s.folderOccupied);
  return actionHint(s.state === 'notOnDrive' ? 'copy' : 'updateDrive', dest);
}

// ── Why a selected project is not copied ─────────────────────────────────────

/** What "Copy / update selected" does with a project. `copy` is the only one it copies. */
type Bucket =
  | 'copy'
  | 'blocked'
  | 'inSync'
  | 'covered'
  | 'localBehind'
  | 'diverged'
  | 'finishElsewhere'
  | 'unsupported'
  | 'missing'
  | 'unreadable'
  | 'checking';

function bucketOf({ status, error }: DriveRow): Bucket {
  if (error) return 'unreadable';
  if (!status) return 'checking';
  switch (status.state) {
    case 'notOnDrive':
      // Not compared at all: the row shows the note, like any status that cannot be read.
      if (status.folderOccupied === 'unchecked') return 'unreadable';
      return status.folderOccupied ? 'blocked' : 'copy';
    case 'driveBehind':
      return 'copy';
    // Held back by another PC's unfinished copy: merging cannot finish it, that PC has to.
    case 'diverged':
      return status.finishOn ? 'finishElsewhere' : 'diverged';
    case 'error':
      return 'unreadable';
    default:
      return status.state;
  }
}

/** Whether "Copy / update selected" copies this project. */
export const isCopyable = (row: DriveRow) => bucketOf(row) === 'copy';

const verb = (n: number) => (n === 1 ? 'needs' : 'need');

/** The skipped kinds, in the order they are listed. */
const SKIPPED: [Exclude<Bucket, 'copy'>, (n: number) => string][] = [
  ['inSync', (n) => `${n} already in sync`],
  ['covered', (n) => `${n} included in another project's copy`],
  ['blocked', (n) => `${n} with the drive folder already in use`],
  ['localBehind', (n) => `${n} ${verb(n)} Update this PC`],
  ['diverged', (n) => `${n} ${verb(n)} Merge into this PC or Overwrite drive`],
  ['finishElsewhere', (n) => `${n} ${verb(n)} finishing on the PC that started the copy`],
  ['unsupported', (n) => `${n} not supported`],
  ['missing', (n) => `${n} with the folder missing on this PC`],
  ['unreadable', (n) => `${n} cannot be checked`],
  ['checking', (n) => `${n} still checking`],
];

export interface SelectionSummary {
  /** How many of the selected projects "Copy / update selected" will copy. */
  copyable: number;
  /** The rest, by reason: "1 already in sync, 1 needs Update this PC". Empty when none. */
  skipped: string;
  /** "0 of 2 can be copied: 1 already in sync, 1 needs Update this PC". Empty when none selected. */
  text: string;
}

export function summarizeSelection(rows: DriveRow[]): SelectionSummary {
  const counts: Partial<Record<Bucket, number>> = {};
  for (const row of rows) {
    const bucket = bucketOf(row);
    counts[bucket] = (counts[bucket] ?? 0) + 1;
  }
  const copyable = counts.copy ?? 0;
  const skipped = SKIPPED.flatMap(([bucket, say]) => {
    const n = counts[bucket] ?? 0;
    return n ? [say(n)] : [];
  }).join(', ');
  const text = rows.length
    ? `${copyable} of ${rows.length} can be copied${skipped ? `: ${skipped}` : ''}`
    : '';
  return { copyable, skipped, text };
}

/**
 * Why a row is skipped by "Copy / update selected", for a row that is selected. Null when it
 * is copied, or when the row already shows the reason itself (still checking, an error).
 */
export function skipReason(row: DriveRow): string | null {
  const s = row.status;
  switch (bucketOf(row)) {
    case 'inSync':
      return 'already in sync';
    case 'covered':
      return `included in ${s?.coveredBy ?? 'another project'}, which holds its copy`;
    case 'blocked':
      return s?.folderOccupied === 'holdsChanges'
        ? "its folder is part of another project's drive copy, which has changes this PC lacks. Bring those changes to this PC first (Update this PC on that project), then copy"
        : 'its folder on the drive already exists and Portal did not create it. Move or rename it first';
    case 'localBehind':
      return 'the drive has changes this PC lacks, and copying would delete them. Use Update this PC';
    case 'diverged':
      return 'the drive has changes this PC lacks, and copying would delete them. Use Merge into this PC, or Overwrite drive';
    case 'finishElsewhere':
      return `its drive copy was started on ${s?.finishOn ?? 'another PC'} and holds things this PC lacks. Finish the copy there ("Update drive"), or use Overwrite drive`;
    case 'unsupported':
      return s?.note ?? 'not supported';
    case 'missing':
      return 'the folder is missing on this PC';
    default:
      return null;
  }
}

/** Outcome lines the row already shows above (QA-378): drops a line, or its text after "tool: ", found in `shown`. */
export function dropRepeated(lines: string[], shown: string): string[] {
  return lines.filter((line) => {
    const tail = line.includes(': ') ? line.slice(line.indexOf(': ') + 2) : line;
    return !(shown.includes(line) || (tail.length > 20 && shown.includes(tail)));
  });
}
