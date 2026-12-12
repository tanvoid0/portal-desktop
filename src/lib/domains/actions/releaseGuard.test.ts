import { describe, expect, it, vi } from 'vitest';

// Only `invoke` is replaced: other modules in this graph import `hasBackend` and
// friends from `$lib/backend`, which a wholesale mock would remove.
vi.mock('$lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/backend')>()),
  invoke: vi.fn(),
}));

import { releaseRisk } from './releaseGuard';
import { resolveCatalogFromFileContent } from './resolver';

const profile = {
  id: '1',
  name: 'demo',
  path: 'D:/demo',
  packageManager: 'pnpm',
  frameworks: [],
};

const catalog = (workflows: string, release = 'release: { ship: ship, rehearse: rehearse }') =>
  resolveCatalogFromFileContent(
    profile,
    `
version: 1
${release}
actions:
  check: { run: pnpm check }
  optimized: { run: cargo build --release }
  sign: { name: Sign, run: node sign.js }
  announce: { name: Announce, run: node announce.js }
  upload_assets: { name: Upload, run: node up.js }
  publish: { name: Publish, run: node do.js }
  publish-dry: { run: node do.js --dry }
  go: { name: Publish to npm, run: node go.mjs }
workflows:
${workflows}
`
  );

const chain = (...ids: string[]) =>
  ids.map((id, i) => `      - { action: ${id}${i ? `, needs: [${ids[i - 1]}]` : ''} }`).join('\n');

const asks = (c: ReturnType<typeof catalog>, ids: string[]) =>
  ids.filter((id) => releaseRisk(c, id) !== null);

describe('releaseRisk with a ship workflow that could not load', () => {
  it('still asks before running one of its publishing actions', () => {
    const c = catalog(
      `  ship:
    steps:
      - { action: check, foreach: { items: "a,b" } }
      - { action: sign, needs: [check] }`
    );

    expect(c.workflows.find((w) => w.id === 'ship')).toBeUndefined();
    expect(asks(c, ['check', 'sign'])).toEqual(['sign']);
  });
});

describe('releaseRisk', () => {
  const full = catalog(`
  ship:
    name: Ship
    steps:
${chain('check', 'optimized', 'publish')}
  rehearse:
    steps:
${chain('check', 'optimized', 'publish-dry')}
  nightly:
    steps:
      - action: publish
`);

  it('asks for the ship and rehearse workflows', () => {
    expect(releaseRisk(full, 'ship')).toEqual({ kind: 'workflow', name: 'Ship' });
    expect(releaseRisk(full, 'rehearse')?.kind).toBe('workflow');
  });

  it('asks for the publishing step alone, in a selection, or inside another workflow', () => {
    const publish = { kind: 'action', name: 'Publish' };
    expect(releaseRisk(full, 'publish')).toEqual(publish);
    expect(releaseRisk(full, ['check', 'publish'])).toEqual(publish);
    expect(releaseRisk(full, 'nightly')).toEqual(publish);
  });

  it('leaves checks, builds and the dry run alone', () => {
    expect(asks(full, ['check', 'optimized', 'publish-dry'])).toEqual([]);
  });

  it('asks for a publishing step that later steps need', () => {
    const c = catalog(
      `  ship:\n    steps:\n${chain('publish', 'announce')}`,
      'release: { ship: ship }'
    );
    expect(asks(c, ['publish', 'announce'])).toEqual(['publish', 'announce']);
  });

  it('asks for a mid-chain step whose name says it publishes', () => {
    const c = catalog(
      `  ship:\n    steps:\n${chain('check', 'go', 'sign')}`,
      'release: { ship: ship }'
    );
    expect(asks(c, ['check', 'go'])).toEqual(['go']);
  });

  it('does not trust a step because the rehearsal runs it too', () => {
    const c = catalog(`
  ship:
    steps:
${chain('check', 'publish', 'sign')}
  rehearse:
    steps:
${chain('check', 'publish')}
`);
    expect(asks(c, ['check', 'publish', 'sign'])).toEqual(['publish', 'sign']);
  });

  it('reads the order of steps that declare no needs', () => {
    const c = catalog(
      '  ship:\n    steps:\n      - action: check\n      - action: upload_assets\n      - action: sign\n',
      'release: { ship: ship }'
    );
    expect(asks(c, ['check', 'upload_assets', 'sign'])).toEqual(['upload_assets', 'sign']);
  });

  it('covers the server-only workflows', () => {
    const c = catalog(
      '  ship:\n    steps:\n      - action: check\n  server:\n    steps:\n      - action: sign\n',
      'release: { ship: ship, server: { ship: server } }'
    );
    expect(releaseRisk(c, 'server')?.kind).toBe('workflow');
    expect(releaseRisk(c, 'sign')?.kind).toBe('action');
  });

  it('says nothing for a project with no release block', () => {
    const c = catalog('  ship:\n    steps:\n      - action: publish\n', '');
    expect(asks(c, ['ship', 'publish'])).toEqual([]);
  });
});
