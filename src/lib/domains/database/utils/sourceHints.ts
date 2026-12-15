/** The id the backend gives Portal's own database (`DbExplorerState::new`). */
export const PORTAL_SOURCE_ID = 'portal-self';

/**
 * Sources found on this machine (`discovery.rs`: `sdk:<id>`, `docker:<id>`) are tried with the
 * default local login. A source built from a saved vault credential has its own id.
 */
const isDiscovered = (sourceId: string) =>
  sourceId.startsWith('sdk:') || sourceId.startsWith('docker:');

/**
 * Whether to offer "save a vault credential": a discovered source the server refused the default
 * login on. The backend ends the error with this sentence (`DEFAULT_CREDS_HINT`) for every
 * Postgres, MySQL and Redis auth failure, so a source already built from a vault credential gets it too,
 * and saving another credential would not help there. The error travels as plain text, so the
 * sentence is the only signal there is.
 */
export const wantsVaultCredential = (sourceId: string, message: string) =>
  isDiscovered(sourceId) && message.includes('as a vault credential for this connection');

/**
 * An errored per-source query (tables, Mongo databases / collections, Redis databases): what
 * Rescan clears so a source whose id stayed the same is tried again. Not the source list itself.
 */
export const isFailedSourceQuery = (queryKey: readonly unknown[], status: string) =>
  queryKey[0] === 'database' && queryKey[1] !== 'sources' && status === 'error';
