import type { DbSource } from '../generated';
import { ENGINES } from './engines';

export const isSqlEngine = (engine: string) => ['sqlite', 'postgres', 'mysql'].includes(engine);

const engineName = (s: DbSource) => ENGINES[s.engine]?.label ?? s.engine;

/**
 * Which source the Query tab runs SQL against, and the sentence that says so (QA-247).
 * It runs on the selected source when that takes SQL, else on the first SQL source; a selected
 * MongoDB / Redis source never takes a query, so the note names that instead of letting the
 * result look like it came from the highlighted collection.
 */
export function querySource(sources: DbSource[], selectedId?: string | null) {
  const selected = sources.find((s) => s.id === selectedId);
  const declined = selected && !isSqlEngine(selected.engine) ? selected : undefined;
  const target = selected && !declined ? selected : sources.find((s) => isSqlEngine(s.engine));

  let note: string;
  if (!target) {
    const lead = declined
      ? `${declined.label} (${engineName(declined)}) does not take queries here, and there`
      : 'There';
    note = `${lead} is no SQL source to run against. Open a .db file to run SQL.`;
  } else if (declined) {
    note = `${declined.label} (${engineName(declined)}) does not take queries here. This tab runs SQL against ${target.label} (${engineName(target)}); select a table in a SQL source to run against that instead.`;
  } else {
    note = `Runs SQL against ${target.label} (${engineName(target)}).`;
  }
  return { target, declined, note };
}
