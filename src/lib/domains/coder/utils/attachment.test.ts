import { describe, expect, it } from 'vitest';
import {
  attachmentName,
  canSaveAttachments,
  composeAttachmentMessage,
  isImageName,
  MAX_ATTACHMENT_BYTES,
  queuedPreview,
  refuseAttachment,
  splitAttachmentMessage,
} from './attachment';

const shot = 'C:\\Users\\me\\AppData\\Roaming\\app\\attachments\\1111\\shot.png';
const notes = '/home/me/.local/share/app/attachments/2222/notes.txt';

describe('composeAttachmentMessage', () => {
  it('is the typed text when nothing is attached', () => {
    expect(composeAttachmentMessage([], ' hello ')).toBe(' hello ');
  });

  it('puts the typed text first and the files after it, one @"path" a line', () => {
    expect(composeAttachmentMessage([shot, notes], ' What is wrong here? ')).toBe(
      `What is wrong here?\n\nAttached files:\n@"${shot}"\n@"${notes}"`
    );
  });

  it('is only the files when nothing was typed', () => {
    expect(composeAttachmentMessage([shot], '  ')).toBe(`Attached files:\n@"${shot}"`);
  });
});

describe('splitAttachmentMessage', () => {
  it('gives back what compose put in', () => {
    const sent = composeAttachmentMessage([shot, notes], 'Look at these');
    expect(splitAttachmentMessage(sent)).toEqual({ text: 'Look at these', paths: [shot, notes] });
  });

  it('reads a message of files alone', () => {
    expect(splitAttachmentMessage(composeAttachmentMessage([notes], ''))).toEqual({
      text: '',
      paths: [notes],
    });
  });

  it('leaves a message with no such block as it is', () => {
    expect(splitAttachmentMessage('Plain @"not/a/block" text')).toEqual({
      text: 'Plain @"not/a/block" text',
      paths: [],
    });
  });

  it('only takes the block when it is the end of the message', () => {
    const quoted = `Attached files:\n@"${shot}"\n\nand then more`;
    expect(splitAttachmentMessage(quoted)).toEqual({ text: quoted, paths: [] });
  });

  it('keeps review comments that came before the files in the text', () => {
    const review = 'A review comment on your changes:\n\n1. a.ts\nFix it.';
    const sent = composeAttachmentMessage([shot], review);
    expect(splitAttachmentMessage(sent)).toEqual({ text: review, paths: [shot] });
  });
});

describe('canSaveAttachments', () => {
  it('is yes on this PC and for a device holding coder.exec', () => {
    expect(canSaveAttachments(null)).toBe(true);
    expect(canSaveAttachments(['coder', 'coder.exec'])).toBe(true);
  });

  it('is no for a device that can run agents but not write for the coder', () => {
    expect(canSaveAttachments(['agents', 'agents.exec', 'coder'])).toBe(false);
    expect(canSaveAttachments([])).toBe(false);
  });
});

describe('attachmentName', () => {
  it('is the last part of either kind of path', () => {
    expect(attachmentName(shot)).toBe('shot.png');
    expect(attachmentName(notes)).toBe('notes.txt');
    expect(attachmentName('plain')).toBe('plain');
  });
});

describe('isImageName', () => {
  it('tells the pictures a model can see', () => {
    expect(['a.PNG', 'b.jpeg', 'c.webp', 'd.gif'].every(isImageName)).toBe(true);
    expect(['a.txt', 'png', 'a.png.exe'].some(isImageName)).toBe(false);
  });
});

describe('queuedPreview', () => {
  it('is a plain message as it is', () => {
    expect(queuedPreview('later')).toBe('later');
  });

  it('counts the files instead of showing their paths', () => {
    expect(queuedPreview(composeAttachmentMessage([shot, notes], 'later'))).toBe(
      'later (+2 files)'
    );
    expect(queuedPreview(composeAttachmentMessage([shot], ''))).toBe('1 file');
  });
});

describe('refuseAttachment', () => {
  it('lets an ordinary file through', () => {
    expect(refuseAttachment({ name: 'a.png', size: 1024 })).toBeNull();
    expect(refuseAttachment({ name: 'a.png', size: MAX_ATTACHMENT_BYTES })).toBeNull();
  });

  it('refuses an empty file and one over the limit, by name', () => {
    expect(refuseAttachment({ name: 'a.png', size: 0 })).toBe('a.png is empty');
    expect(refuseAttachment({ name: 'big.zip', size: MAX_ATTACHMENT_BYTES + 1 })).toBe(
      'big.zip is over the 20 MB limit'
    );
  });
});
