import { invoke } from '$lib/backend';
import type {
  ColumnInfo,
  DbSource,
  EditPreview,
  MongoPage,
  QueryResult,
  RedisDb,
  RedisScan,
  RedisValue,
  RedisWrite,
  TableInfo,
} from '../generated';

// Rust types are already camelCase (ts-rs), so no normalize step.
// Tauri maps camelCase arg keys to the snake_case Rust params.
export const listSources = () => invoke<DbSource[]>('db_list_sources');
export const openSqlite = (path: string) => invoke<DbSource>('db_open_sqlite', { path });
export const listTables = (sourceId: string) => invoke<TableInfo[]>('db_list_tables', { sourceId });
export const describeTable = (sourceId: string, table: string) =>
  invoke<ColumnInfo[]>('db_describe_table', { sourceId, table });
export const fetchRows = (sourceId: string, table: string, limit: number, offset: number) =>
  invoke<QueryResult>('db_fetch_rows', { sourceId, table, limit, offset });
export const runQuery = (sourceId: string, sql: string) =>
  invoke<QueryResult>('db_run_query', { sourceId, sql });

// Editing (P2) — read-only is the default, toggled per source.
/** `scope` is set for MongoDB / Redis (per database); SQL sources omit it. */
export const setEditable = (sourceId: string, editable: boolean, scope?: string) =>
  invoke<void>('db_set_editable', { sourceId, editable, scope });

export const previewUpdate = (
  sourceId: string,
  table: string,
  pkColumn: string,
  pkValue: unknown,
  column: string,
  newValue: unknown
) =>
  invoke<EditPreview>('db_preview_update', {
    sourceId,
    table,
    pkColumn,
    pkValue,
    column,
    newValue,
  });
export const applyUpdate = (
  sourceId: string,
  table: string,
  pkColumn: string,
  pkValue: unknown,
  column: string,
  newValue: unknown
) =>
  invoke<QueryResult>('db_apply_update', {
    sourceId,
    table,
    pkColumn,
    pkValue,
    column,
    newValue,
  });

export const previewInsert = (sourceId: string, table: string, values: [string, unknown][]) =>
  invoke<EditPreview>('db_preview_insert', { sourceId, table, values });
export const applyInsert = (sourceId: string, table: string, values: [string, unknown][]) =>
  invoke<QueryResult>('db_apply_insert', { sourceId, table, values });

export const previewDelete = (
  sourceId: string,
  table: string,
  pkColumn: string,
  pkValue: unknown
) => invoke<EditPreview>('db_preview_delete', { sourceId, table, pkColumn, pkValue });
export const applyDelete = (sourceId: string, table: string, pkColumn: string, pkValue: unknown) =>
  invoke<QueryResult>('db_apply_delete', { sourceId, table, pkColumn, pkValue });

// MongoDB (P3) — documents travel as extended-JSON text (see mongo.rs); `id` is
// the `_id` text a MongoDoc carries, sent back verbatim.
export const mongoListDatabases = (sourceId: string) =>
  invoke<string[]>('db_mongo_list_databases', { sourceId });
export const mongoListCollections = (sourceId: string, database: string) =>
  invoke<string[]>('db_mongo_list_collections', { sourceId, database });
export const mongoFind = (
  sourceId: string,
  database: string,
  collection: string,
  filter: string,
  limit: number,
  skip: number
) =>
  invoke<MongoPage>('db_mongo_find', {
    sourceId,
    database,
    collection,
    filter,
    limit,
    skip,
  });
export const mongoInsert = (sourceId: string, database: string, collection: string, doc: string) =>
  invoke<string>('db_mongo_insert', { sourceId, database, collection, doc });
export const mongoReplace = (
  sourceId: string,
  database: string,
  collection: string,
  id: string,
  doc: string
) => invoke<void>('db_mongo_replace', { sourceId, database, collection, id, doc });
export const mongoDelete = (sourceId: string, database: string, collection: string, id: string) =>
  invoke<void>('db_mongo_delete', { sourceId, database, collection, id });

// Redis (P4): `dbIndex` is the logical database; `cursor` is SCAN's u64 as text.
export const redisListDatabases = (sourceId: string) =>
  invoke<RedisDb[]>('db_redis_list_databases', { sourceId });
export const redisScan = (sourceId: string, dbIndex: number, pattern: string, cursor: string) =>
  invoke<RedisScan>('db_redis_scan', { sourceId, dbIndex, pattern, cursor });
export const redisGet = (sourceId: string, dbIndex: number, key: string) =>
  invoke<RedisValue>('db_redis_get', { sourceId, dbIndex, key });
/** The exact command a write would run (no connection). */
export const redisPreview = (sourceId: string, dbIndex: number, write: RedisWrite) =>
  invoke<string>('db_redis_preview', { sourceId, dbIndex, write });
export const redisWrite = (sourceId: string, dbIndex: number, write: RedisWrite) =>
  invoke<void>('db_redis_write', { sourceId, dbIndex, write });
/**
 * A write refused because the key is no longer what the editor loaded (changed, deleted
 * or expired). Matches the CHANGED / VANISHED messages in `redis.rs`, which keep these phrases.
 */
export const isRedisConflict = (e: unknown) =>
  /changed since you opened it|no longer exists/.test(String(e));
export const isRedisVanished = (e: unknown) => /no longer exists/.test(String(e));
