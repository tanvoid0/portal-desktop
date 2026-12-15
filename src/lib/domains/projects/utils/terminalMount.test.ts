import { describe, expect, it } from 'vitest';
import { terminalOpenedAfter } from './terminalMount';

/** What the details page remembers while it is walked through `visits` of [project, tab]. */
function walk(...visits: [string, string][]): (string | null)[] {
  let opened: string | null = null;
  return visits.map(([project, tab]) => (opened = terminalOpenedAfter(opened, tab, project)));
}

describe('terminalOpenedAfter (QA-208)', () => {
  it('starts nothing on the overview, opens on the Terminal tab and keeps it across tabs', () => {
    expect(walk(['1', 'overview'], ['1', 'terminal'], ['1', 'actions'], ['1', 'overview'])).toEqual(
      [null, '1', '1', '1']
    );
  });

  it('forgets project 1 once project 2 is shown, so 1 overview starts no shell', () => {
    expect(
      walk(['1', 'terminal'], ['2', 'overview'], ['1', 'overview'], ['1', 'terminal'])
    ).toEqual(['1', null, null, '1']);
  });

  it('moves from one project terminal to the next', () => {
    expect(walk(['1', 'terminal'], ['2', 'terminal'], ['2', 'env'])).toEqual(['1', '2', '2']);
  });
});
