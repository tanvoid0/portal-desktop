import { describe, expect, it } from 'vitest';
import { deleteProjectMessage } from './deleteProject';

describe('deleteProjectMessage', () => {
  it('names the project and says only the Portal record goes', () => {
    const msg = deleteProjectMessage('QA Notes');
    expect(msg).toContain('"QA Notes"');
    expect(msg).toContain('from Portal only');
  });

  it('says plainly that files on disk are not deleted', () => {
    const msg = deleteProjectMessage('QA Notes');
    expect(msg).toContain('files are not deleted');
    expect(msg).toContain('folder stays on disk');
  });
});
