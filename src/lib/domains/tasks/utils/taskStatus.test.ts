import { describe, expect, it } from 'vitest';
import { moveToNextLabel, nextTaskStatus, statusMoveNotice, undoOutcome } from './taskStatus';

describe('nextTaskStatus', () => {
  it('steps To Do > In Progress > Completed > Cancelled and wraps', () => {
    expect(nextTaskStatus('pending')).toBe('in-progress');
    expect(nextTaskStatus('in-progress')).toBe('completed');
    expect(nextTaskStatus('completed')).toBe('cancelled');
    expect(nextTaskStatus('cancelled')).toBe('pending');
  });

  it('starts an unknown status over at To Do', () => {
    expect(nextTaskStatus('open')).toBe('pending');
  });
});

describe('moveToNextLabel', () => {
  it('names the status the press leads to, in the words the board uses', () => {
    expect(moveToNextLabel('pending')).toBe('Move to In Progress');
    expect(moveToNextLabel('in-progress')).toBe('Move to Completed');
  });
});

describe('statusMoveNotice', () => {
  it('names the destination so a card that slid out of view can be found', () => {
    const notice = statusMoveNotice(
      { status: 'in-progress' },
      { title: 'Fix login', status: 'completed' },
      false,
      false
    );
    expect(notice?.title).toBe('Moved to Completed');
    expect(notice?.description).toContain('Fix login');
  });

  it('says where a task went when the move files it under Archive', () => {
    const notice = statusMoveNotice(
      { status: 'completed' },
      { title: 'Fix login', status: 'cancelled' },
      false,
      true
    );
    expect(notice?.title).toBe('Moved to Archive');
    expect(notice?.description).toContain('cancelled');
  });

  it('gives a move back out of Archive the plain notice', () => {
    const notice = statusMoveNotice(
      { status: 'cancelled' },
      { title: 'Fix login', status: 'pending' },
      true,
      false
    );
    expect(notice?.title).toBe('Moved to To Do');
  });

  it('stays quiet when the status did not change', () => {
    expect(
      statusMoveNotice({ status: 'pending' }, { title: 'x', status: 'pending' }, false, false)
    ).toBeNull();
  });

  it('offers Undo for a move into a status, but not for a move out of Completed', () => {
    const into = statusMoveNotice(
      { status: 'pending' },
      { title: 'x', status: 'completed' },
      false,
      false
    );
    const outOf = statusMoveNotice(
      { status: 'completed' },
      { title: 'x', status: 'in-progress' },
      false,
      false
    );
    expect(into?.undoable).toBe(true);
    expect(outOf?.undoable).toBe(false);
  });

  it('offers no Undo for Completed moved to Cancelled either, though it says Archive', () => {
    const notice = statusMoveNotice(
      { status: 'completed' },
      { title: 'x', status: 'cancelled' },
      false,
      true
    );
    expect(notice?.title).toBe('Moved to Archive');
    expect(notice?.undoable).toBe(false);
  });
});

describe('undoOutcome', () => {
  it('undoes only while the task is still in the status the move left it in', () => {
    expect(undoOutcome({ status: 'in-progress' }, { status: 'in-progress' })).toBe('undo');
    expect(undoOutcome({ status: 'completed' }, { status: 'in-progress' })).toBe('changed');
  });

  it('reports a task that is gone', () => {
    expect(undoOutcome(null, { status: 'in-progress' })).toBe('gone');
  });
});
