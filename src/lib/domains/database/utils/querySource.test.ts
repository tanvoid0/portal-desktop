import { describe, it, expect } from 'vitest';
import { querySource } from './querySource';
import type { DbSource } from '../generated';

const src = (id: string, engine: string, label = id): DbSource => ({
  id,
  label,
  engine,
  detail: '',
  editable: false,
  editableScopes: [],
});

const portal = src('portal', 'sqlite', 'Portal (this app)');
const other = src('other', 'postgres', 'Warehouse');
const mongo = src('mongo', 'mongodb', 'Local Mongo');
const redis = src('redis', 'redis', 'Local Redis');

describe('querySource', () => {
  it('runs on the selected source when it takes SQL', () => {
    const r = querySource([portal, other], 'other');
    expect(r.target?.id).toBe('other');
    expect(r.declined).toBeUndefined();
    expect(r.note).toBe('Runs SQL against Warehouse (Postgres).');
  });

  it('falls back to the first SQL source with nothing selected', () => {
    const r = querySource([mongo, portal, other], null);
    expect(r.target?.id).toBe('portal');
    expect(r.declined).toBeUndefined();
  });

  it('falls back for a Mongo or Redis selection and says that it does not take queries', () => {
    for (const picked of [mongo, redis]) {
      const r = querySource([picked, portal], picked.id);
      expect(r.target?.id).toBe('portal');
      expect(r.declined?.id).toBe(picked.id);
      expect(r.note).toContain(`${picked.label} (`);
      expect(r.note).toContain('does not take queries here');
      expect(r.note).toContain('against Portal (this app)');
    }
  });

  it('has no target when there is no SQL source, and still says why', () => {
    const none = querySource([mongo, redis], 'mongo');
    expect(none.target).toBeUndefined();
    expect(none.note).toContain('does not take queries here');
    expect(none.note).toContain('no SQL source');
    expect(querySource([], null).note).toBe(
      'There is no SQL source to run against. Open a .db file to run SQL.'
    );
  });

  it('ignores a selected id that no longer exists', () => {
    const r = querySource([portal], 'gone');
    expect(r.target?.id).toBe('portal');
    expect(r.declined).toBeUndefined();
  });
});
