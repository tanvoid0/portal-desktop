import { describe, expect, it } from 'vitest';
import { tsconfigNamesFiles } from './tsconfig';

describe('tsconfigNamesFiles', () => {
  it('a solution-style tsconfig names nothing', () => {
    expect(tsconfigNamesFiles('{"files": [], "references": [{"path": "./a"}]}')).toBe(false);
    expect(tsconfigNamesFiles('{"files": [], "include": [], "references": []}')).toBe(false);
  });

  it('files, include, or neither (tsc then takes the whole folder) name files', () => {
    expect(tsconfigNamesFiles('{"files": ["main.ts"]}')).toBe(true);
    expect(tsconfigNamesFiles('{"files": [], "include": ["src"]}')).toBe(true);
    expect(tsconfigNamesFiles('{"extends": "expo/tsconfig.base"}')).toBe(true);
    expect(tsconfigNamesFiles('{}')).toBe(true);
  });

  it('reads comments, trailing commas and a BOM, and keeps strings that look like them', () => {
    const bom = String.fromCharCode(0xfeff);
    const jsonc = `{
      // solution file
      "files": [], /* nothing here */
      "references": [{ "path": "https://x/a,]" },],
    }`;
    expect(tsconfigNamesFiles(bom + jsonc)).toBe(false);
  });

  it('a file that cannot be parsed still counts, nothing read does not', () => {
    expect(tsconfigNamesFiles('{ nope')).toBe(true);
    expect(tsconfigNamesFiles(undefined)).toBe(false);
  });
});
