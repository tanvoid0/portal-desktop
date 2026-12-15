/**
 * Whether a root tsconfig.json names files for `tsc --noEmit` to check. A solution-style one
 * (`"files": []` with no `include`, only `references`, as Vite templates ship) checks nothing and
 * exits 0, which would show as a pass.
 *
 * A file that cannot be parsed still counts: it exists, and `tsc` reports what is wrong with it.
 * Not a string (nothing was read): no.
 */
export function tsconfigNamesFiles(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  let config: unknown;
  try {
    config = JSON.parse(stripJsonc(raw));
  } catch {
    return true;
  }
  if (!config || typeof config !== 'object') return true;
  const { files, include } = config as { files?: unknown; include?: unknown };
  const emptyFiles = Array.isArray(files) && files.length === 0;
  const emptyInclude = !Array.isArray(include) || include.length === 0;
  return !(emptyFiles && emptyInclude);
}

/** tsconfig.json is JSONC: drop the BOM, comments and trailing commas, leaving strings alone. */
function stripJsonc(text: string): string {
  return text
    .replace(/^\uFEFF/, '')
    .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, str?: string) => str ?? '')
    .replace(/("(?:\\.|[^"\\])*")|,(\s*[}\]])/g, (_, str?: string, rest = '') => str ?? rest);
}
