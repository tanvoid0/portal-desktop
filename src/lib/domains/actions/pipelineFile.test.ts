import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ read: vi.fn(), post: vi.fn() }));
// One `invoke` now serves both the file read and the check, so the mock splits
// them by command name.
vi.mock('$lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/backend')>()),
  invoke: (command: string, args?: unknown) =>
    command === 'coder_read_file' ? h.read(command, args) : h.post(command, args),
}));

import { loadPortalPipelineFile, reloadAndValidatePortalPipelineFile } from './pipelineFile';
import { profileFromDirectory } from './profile';
import { releaseRisk } from './releaseGuard';
import { mergeCatalog } from './resolver';

const RAW = `
version: 1
release: { ship: ci }
actions:
  fan: { run: node item.js }
  publish: { run: node publish.js }
workflows:
  ci:
    steps:
      - { action: fan, foreach: { items: [a], as: PATH } }
      - { action: publish, needs: [fan] }
  good:
    steps:
      - { action: fan, foreach: { items: [a] } }
`;
const REFUSED = {
  workflow: 'ci',
  message: "foreach on 'fan': `as: PATH` is reserved; pick another variable name",
};

beforeEach(() => {
  h.read.mockReset().mockResolvedValue(RAW);
  h.post.mockReset().mockResolvedValue([REFUSED]);
});

describe('workflows the backend would refuse (pipeline_check)', () => {
  it('leaves only that workflow out, with the backend message', async () => {
    const file = (await loadPortalPipelineFile('D:/demo'))!.file;

    expect(h.post).toHaveBeenCalledWith('pipeline_check', { yaml: RAW });
    expect(Object.keys(file.workflows!)).toEqual(['good']);
    expect(Object.keys(file.skippedWorkflows!)).toEqual(['ci']);
    expect(file.warnings).toEqual([
      `Workflow "ci": ${REFUSED.message}. Only this workflow is left out until the file is fixed.`,
    ]);
  });

  it('puts no default in its place, and the release guard still reads it', async () => {
    const file = (await loadPortalPipelineFile('D:/demo'))!.file;
    const catalog = mergeCatalog(profileFromDirectory('D:/demo'), { file });

    // The directory profile has a default `ci`; the file's own `ci` is the one meant.
    expect(catalog.workflows.map((w) => w.id)).toEqual(['good']);
    expect(catalog.warnings).toEqual(file.warnings);
    expect(releaseRisk(catalog, 'publish')).toEqual({ kind: 'action', name: 'publish' });
  });

  it('throws for the doctor verify', async () => {
    await expect(reloadAndValidatePortalPipelineFile('D:/demo')).rejects.toThrow(
      `Workflow "ci": ${REFUSED.message}`
    );
  });

  it('keeps the whole file when the backend cannot say', async () => {
    for (const answer of [
      () => h.post.mockRejectedValue(new Error('Invalid pipeline file')),
      () => h.post.mockResolvedValue(null),
    ]) {
      answer();
      for (const load of [loadPortalPipelineFile, reloadAndValidatePortalPipelineFile]) {
        const file = (await load('D:/demo'))!.file;
        expect(Object.keys(file.workflows!)).toEqual(['ci', 'good']);
        expect(file).not.toHaveProperty('warnings');
      }
    }
  });

  it('does not ask about a file with no foreach', async () => {
    h.read.mockResolvedValue('version: 1\nactions:\n  a: { run: echo }\n');
    await loadPortalPipelineFile('D:/demo');
    await reloadAndValidatePortalPipelineFile('D:/demo');

    expect(h.post).not.toHaveBeenCalled();
  });
});
