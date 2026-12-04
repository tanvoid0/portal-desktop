import type { DbSource } from '../generated';

/** Scope key for a Mongo database's `system.*` collections (matches the backend). */
export const systemScope = (db: string) => `${db}/system.*`;

export const isSystemCollection = (collection: string) => collection.startsWith('system.');

/** Whether a Redis logical database is switched on. */
export const redisEditable = (source: DbSource | undefined, dbIndex: number | string) =>
  (source?.editableScopes ?? []).includes(String(dbIndex));
