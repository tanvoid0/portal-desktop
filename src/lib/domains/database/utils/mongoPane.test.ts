import { describe, it, expect } from 'vitest';
import { idProblem, isDirty, lastPageIndex, nextPage, pageWhenEmpty } from './mongoPane';

describe('lastPageIndex', () => {
  it('is the page that holds the last document', () => {
    expect(lastPageIndex(0, 50)).toBe(0);
    expect(lastPageIndex(1, 50)).toBe(0);
    expect(lastPageIndex(50, 50)).toBe(0);
    expect(lastPageIndex(51, 50)).toBe(1);
    expect(lastPageIndex(100, 50)).toBe(1);
    expect(lastPageIndex(101, 50)).toBe(2);
  });
});

describe('pageWhenEmpty', () => {
  it('steps back to the last page with documents after its only document was deleted (QA-254)', () => {
    // 101 documents, 3rd page (index 2) held one; now 100 remain
    expect(pageWhenEmpty(2, 100, 50)).toBe(1);
  });

  it('goes straight to the last page when several pages went at once', () => {
    expect(pageWhenEmpty(5, 120, 50)).toBe(2);
    expect(pageWhenEmpty(5, 0, 50)).toBe(0);
  });

  it('still steps back when the total is not trustworthy, and never goes forward', () => {
    expect(pageWhenEmpty(3, 500, 50)).toBe(2);
    expect(pageWhenEmpty(0, 500, 50)).toBe(0);
    expect(pageWhenEmpty(1, 0, 50)).toBe(0);
  });
});

describe('isDirty', () => {
  it('is true while an open document differs from what it was loaded with', () => {
    expect(isDirty(true, '{"a":1}', '{"a":1}')).toBe(false);
    expect(isDirty(true, '{"a":2}', '{"a":1}')).toBe(true);
    expect(isDirty(false, '{"a":2}', '{"a":1}')).toBe(false);
  });
});

describe('nextPage', () => {
  it('is available while the total says there are more documents', () => {
    expect(nextPage(0, 101, 50, null)).toBe('available');
    expect(nextPage(1, 101, 50, null)).toBe('available');
  });

  it('is last when the total says there is nothing more', () => {
    expect(nextPage(1, 101, 50, null)).toBe('available');
    expect(nextPage(2, 101, 50, null)).toBe('last');
    expect(nextPage(0, 50, 50, null)).toBe('last');
  });

  it('is dry once a page ahead came back empty although the total claimed more', () => {
    // total says 500, page index 3 came back empty: from page 2 on, Next must stop
    expect(nextPage(1, 500, 50, 3)).toBe('available');
    expect(nextPage(2, 500, 50, 3)).toBe('dry');
    expect(nextPage(4, 500, 50, 3)).toBe('dry');
    expect(nextPage(2, 500, 50, null)).toBe('available');
  });

  it('stays dry when a lower-bound total changes from page to page (count timed out)', () => {
    // 100 matches, count_documents times out: the backend reports skip + docs + 1 on a full
    // page, so the total is 51, then 101, and the empty page 2 reports 100.
    expect(nextPage(0, 51, 50, null)).toBe('available'); // page 0
    expect(nextPage(1, 101, 50, null)).toBe('available'); // page 1, Next goes to page 2
    // page 2 came back empty (total 100): the effect records it and steps back to page 1,
    // whose cached data still says 101
    expect(nextPage(1, 101, 50, 2)).toBe('dry');
    // and page 0 may still go forward to the page that has documents
    expect(nextPage(0, 51, 50, 2)).toBe('available');
  });

  it('is last by the exact total after the last document of the last page was deleted (QA-254)', () => {
    // 100 documents remain, page 2 came back empty; page 1 has the fresh total
    expect(nextPage(1, 100, 50, 2)).toBe('last');
  });
});

describe('idProblem', () => {
  it('names the documents Save / Delete cannot act on (QA-242)', () => {
    expect(idProblem({ id: null })).toMatch(/no _id/);
    expect(idProblem({ id: 'null' })).toMatch(/null _id/);
  });

  it('lets every other _id through', () => {
    expect(idProblem({ id: '{"$oid":"507f1f77bcf86cd799439011"}' })).toBeNull();
    expect(idProblem({ id: '"null"' })).toBeNull();
    expect(idProblem({ id: '0' })).toBeNull();
  });
});
