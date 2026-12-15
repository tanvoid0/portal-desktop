import { describe, expect, it, vi } from 'vitest';

const read = vi.hoisted(() => vi.fn());
// Only `invoke` is replaced: other modules in this graph import `hasBackend` and
// friends from `$lib/backend`, which a wholesale mock would remove.
vi.mock('$lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/backend')>()),
  invoke: read,
}));

import { buildDefaultActions, buildDefaultWorkflows } from './defaults';
import { profileFromDirectory } from './profile';
import { mergeCatalog, resolveCatalogFromFileContent, resolveDirectoryCatalog } from './resolver';
import { parsePortalPipelineFile } from './pipelineFile';
import type { ProjectAutomationProfile } from './types';

function nodeProfile(overrides: Partial<ProjectAutomationProfile> = {}): ProjectAutomationProfile {
  return {
    id: '1',
    name: 'demo',
    path: 'D:/demo',
    packageManager: 'pnpm',
    frameworks: ['Next.js'],
    framework: 'Next.js',
    ...overrides,
  };
}

describe('parsePortalPipelineFile', () => {
  it('parses YAML version 1', () => {
    const file = parsePortalPipelineFile(`
version: 1
actions:
  migrate:
    name: Migrate DB
    run: pnpm db:migrate
    category: utility
workflows:
  release:
    name: Release
    steps:
      - action: install
      - action: migrate
        needs: [install]
`);
    expect(file.version).toBe(1);
    expect(file.actions?.migrate?.run).toBe('pnpm db:migrate');
    expect(file.workflows?.release?.steps).toHaveLength(2);
  });

  it('parses JSON', () => {
    const file = parsePortalPipelineFile(
      JSON.stringify({
        version: 1,
        actions: { ping: { run: 'echo ok', name: 'Ping' } },
      })
    );
    expect(file.actions?.ping?.run).toBe('echo ok');
  });

  it('rejects unsupported version', () => {
    expect(() => parsePortalPipelineFile('version: 99\n')).toThrow(/version/);
  });

  it('rejects an action with an empty run command', () => {
    expect(() =>
      parsePortalPipelineFile('version: 1\nactions:\n  build:\n    run: "   "\n')
    ).toThrow(/non-empty `run`/);
  });

  it('strict mode rejects a workflow step referencing an unknown action; default keeps the file', () => {
    const raw =
      'version: 1\nactions:\n  a:\n    run: echo\nworkflows:\n  bad:\n    steps:\n      - action: nope\n';
    expect(() => parsePortalPipelineFile(raw, true)).toThrow(/unknown action "nope"/);
    expect(parsePortalPipelineFile(raw).actions?.a?.run).toBe('echo');
  });

  it('accepts a workflow referencing a reserved default id', () => {
    const file = parsePortalPipelineFile(
      'version: 1\nworkflows:\n  ok:\n    steps:\n      - action: install\n'
    );
    expect(file.workflows?.ok?.steps[0].action).toBe('install');
  });
});

describe('buildDefaultActions', () => {
  it('uses package manager and metadata commands', () => {
    const actions = buildDefaultActions(
      nodeProfile({
        buildCommand: 'pnpm build',
        startCommand: 'pnpm dev',
        testCommand: 'pnpm test',
      })
    );
    const byId = Object.fromEntries(actions.map((a) => [a.id, a]));
    expect(byId.install?.command).toBe('pnpm install');
    expect(byId.build?.command).toBe('pnpm build');
    expect(byId.dev?.command).toBe('pnpm dev');
    expect(byId.test?.command).toBe('pnpm test');
    expect(byId.dev?.longRunning).toBe(true);
  });

  it('builds rust defaults for cargo projects', () => {
    const actions = buildDefaultActions(
      nodeProfile({
        packageManager: 'cargo',
        frameworks: ['Rust'],
        framework: 'Rust',
        buildCommand: undefined,
        startCommand: undefined,
      })
    );
    expect(actions.find((a) => a.id === 'build')?.command).toBe('cargo build');
  });

  it('includes ci workflow', () => {
    const actions = buildDefaultActions(nodeProfile());
    const workflows = buildDefaultWorkflows(actions);
    expect(workflows.find((w) => w.id === 'ci')?.steps.map((s) => s.action)).toEqual([
      'install',
      'test',
      'build',
    ]);
  });
});

describe('mergeCatalog priority', () => {
  it('file overrides custom overrides defaults', () => {
    const profile = nodeProfile();
    const catalog = resolveCatalogFromFileContent(
      profile,
      `
version: 1
actions:
  build:
    name: Custom Build
    run: echo from-file
workflows:
  ship:
    steps:
      - action: build
`,
      {
        customActions: [
          {
            id: 'build',
            name: 'DB Build',
            source: 'custom',
            runner: 'local',
            command: 'echo from-custom',
          },
        ],
        includeLint: false,
      }
    );

    const build = catalog.actions.find((a) => a.id === 'build');
    expect(build?.command).toBe('echo from-file');
    expect(build?.source).toBe('file');
    expect(catalog.workflows.find((w) => w.id === 'ship')).toBeTruthy();
    expect(catalog.workflows.find((w) => w.id === 'ci')).toBeTruthy();
  });

  it('leaves ${VAR} placeholders for the backend to quote, never splicing values in', () => {
    // A folder scanned as `a & calc` must not become shell syntax (the backend
    // fills placeholders quoted, from the parameters actionsService sends).
    const catalog = resolveCatalogFromFileContent(
      nodeProfile({ name: 'a & calc', path: 'D:/x/$(id)' }),
      'version: 1\nactions:\n  tag:\n    run: echo ${PROJECT_NAME} ${PROJECT_PATH}\n'
    );
    expect(catalog.actions.find((a) => a.id === 'tag')?.command).toBe(
      'echo ${PROJECT_NAME} ${PROJECT_PATH}'
    );
  });

  // QA-327: the catalog dropped a file action's `cwd` and `env`, so a plain run (and a
  // workflow without `foreach`) ran in the project root with none of the env, while a
  // `foreach` workflow, planned by the backend, had both.
  describe('cwd and env of a file action', () => {
    const catalogFor = (path: string, yaml: string) =>
      resolveCatalogFromFileContent(nodeProfile({ path }), yaml, { includeLint: false });
    const where = (path: string, def: string) =>
      catalogFor(
        path,
        `version: 1\nactions:\n  where:\n    run: node where.js\n${def}`
      ).actions.find((a) => a.id === 'where');

    it('makes cwd absolute under the project, as the release runner does', () => {
      expect(where('D:/demo', '    cwd: server\n')?.cwd).toBe('D:/demo/server');
      expect(where('D:\\demo\\', '    cwd: apps/gym\n')?.cwd).toBe('D:\\demo\\apps\\gym');
      expect(where('/home/demo', '    cwd: server\n')?.cwd).toBe('/home/demo/server');
    });

    it('keeps an absolute cwd as it is', () => {
      expect(where('D:/demo', '    cwd: E:/elsewhere\n')?.cwd).toBe('E:/elsewhere');
    });

    it('resolves . and .. in cwd, so the run is filed where it executes', () => {
      expect(where('D:/demo', '    cwd: apps/../server\n')?.cwd).toBe('D:/demo/server');
      expect(where('D:\\demo', '    cwd: ./apps/./web\n')?.cwd).toBe('D:\\demo\\apps\\web');
      expect(where('D:\\demo', '    cwd: ..\\other\n')?.cwd).toBe('D:\\other');
      expect(where('\\\\srv\\share\\demo', '    cwd: ../x\n')?.cwd).toBe('\\\\srv\\share\\x');
      // Never above the drive: a bare "D:" would mean the drive's current folder.
      expect(where('D:/demo', '    cwd: ../../..\n')?.cwd).toBe('D:/');
    });

    it('lets a cwd that leaves the project run, with a visible warning naming it', () => {
      for (const [path, cwd] of [
        ['D:/demo', '../other'],
        ['D:\\demo', 'apps\\..\\..\\other'],
        ['D:/demo', 'E:/elsewhere'],
        ['/home/demo', '/srv/x'],
      ]) {
        const catalog = catalogFor(
          path,
          `version: 1\nactions:\n  where:\n    run: x\n    cwd: ${cwd}\n`
        );
        const action = catalog.actions.find((a) => a.id === 'where');
        expect(action?.cwd, cwd).toBeTruthy();
        const warning = catalog.warnings.find((w) => w.includes('where'));
        expect(warning, cwd).toContain('outside the project');
        expect(warning, cwd).toContain(cwd);
      }
    });

    it('does not warn about a cwd inside the project', () => {
      const catalog = catalogFor(
        'D:/demo',
        'version: 1\nactions:\n  where:\n    run: x\n    cwd: apps/../server\n'
      );
      expect(catalog.warnings).toEqual([]);
    });

    it('carries env, scalars as the text the backend reads', () => {
      const env = where(
        'D:/demo',
        '    env:\n      FOO: bar\n      PORT: 3000\n      FLAG: true\n'
      )?.env;
      expect(env).toEqual({ FOO: 'bar', PORT: '3000', FLAG: 'true' });
    });

    it('leaves cwd and env off an action that declares none', () => {
      const action = where('D:/demo', '');
      expect(action).toBeDefined();
      expect(action).not.toHaveProperty('cwd');
      expect(action).not.toHaveProperty('env');
    });

    it('says so when an env value is not text, and leaves that variable out', () => {
      const catalog = catalogFor(
        'D:/demo',
        'version: 1\nactions:\n  where:\n    run: x\n    env:\n      OK: "1"\n      BAD: [a, b]\n'
      );
      expect(catalog.actions.find((a) => a.id === 'where')?.env).toEqual({ OK: '1' });
      expect(catalog.warnings.some((w) => w.includes('where') && w.includes('BAD'))).toBe(true);
    });
  });

  it('warns on unknown workflow action refs', () => {
    const catalog = mergeCatalog(profileFromDirectory('/tmp/x'), {
      file: {
        version: 1,
        workflows: {
          broken: {
            steps: [{ action: 'does-not-exist' }],
          },
        },
      },
      includeLint: false,
      skipFileLoad: true,
    });
    expect(catalog.warnings.some((w) => w.includes('does-not-exist'))).toBe(true);
  });
});

describe('foreach steps (QA-199)', () => {
  const file = (foreach: string) =>
    `version: 1\nactions:\n  qa-fan:\n    run: node item.js\nworkflows:\n  fan:\n    steps:\n      - action: install\n      - action: qa-fan\n        needs: [install]\n        foreach: ${foreach}\n`;

  it('survives into the catalog workflow step', () => {
    const catalog = resolveCatalogFromFileContent(
      nodeProfile(),
      file('{ items: [alpha, beta, gamma], as: WHO }')
    );
    const steps = catalog.workflows.find((w) => w.id === 'fan')?.steps;
    expect(steps?.[0].foreach).toBeUndefined();
    expect(steps?.[1]).toMatchObject({
      action: 'qa-fan',
      needs: ['install'],
      foreach: { items: ['alpha', 'beta', 'gamma'], as: 'WHO' },
    });
  });

  it('keeps an items_file list as declared', () => {
    const catalog = resolveCatalogFromFileContent(nodeProfile(), file('{ items_file: apps.txt }'));
    expect(catalog.workflows.find((w) => w.id === 'fan')?.steps[1].foreach).toEqual({
      items_file: 'apps.txt',
    });
  });

  const fan = (foreach: string, strict = false) =>
    parsePortalPipelineFile(file(foreach), strict).workflows?.fan.steps[1].foreach;

  it('loads a file whose list is only bad at run time, so the catalog is never hidden', () => {
    // The backend refuses these with its own message when the workflow runs.
    for (const foreach of [
      '{}',
      '{ items: [] }',
      '{ items: [a, a] }',
      '{ items: [a, ""] }',
      '{ items: [1.0, 1] }',
      '{ items_file: "" }',
      '{ items: [a], as: "" }',
      // Text to the backend, which reports a bad name per workflow.
      '{ items: [a], as: 4 }',
      '{ items_file: 3 }',
      '{ items: [a, ~] }',
      '~',
    ]) {
      expect(() => fan(foreach), foreach).not.toThrow();
    }
    expect(fan('{ items: [a, b] }')).toEqual({ items: ['a', 'b'] });
    expect(fan('{ items: [1, 2], as: N }')).toEqual({ items: [1, 2], as: 'N' });
    expect(fan('{ items: [], items_file: l.txt }')).toEqual({ items: [], items_file: 'l.txt' });
  });

  it('strict (doctor verify) also rejects no items and repeated items, naming workflow and action', () => {
    for (const [foreach, message] of [
      ['{}', /"fan": foreach on 'qa-fan' needs a non-empty `items` or an `items_file`/],
      ['{ items: [] }', /foreach on 'qa-fan' needs a non-empty/],
      ['{ items: [a, a] }', /foreach on 'qa-fan' repeats item 'a'/],
    ] as const) {
      expect(() => fan(foreach, true), foreach).toThrow(message);
    }
    // Blank items and a blank path are the backend's call; `1.0` and `1` are one YAML number.
    expect(() => fan('{ items: [a, ""] }', true)).not.toThrow();
    expect(() => fan('{ items_file: "" }', true)).not.toThrow();
    expect(() => fan('{ items: [1.0, 1] }', true)).not.toThrow();
    expect(fan('{ items: [], items_file: l.txt }', true)).toBeTruthy();
    expect(fan('~', true)).toBeNull();
  });

  it('strict rejects a foreach of the wrong shape; otherwise only its workflow is left out', () => {
    for (const [foreach, message] of [
      ['{ items: [[a]] }', /`items` must be a list of strings/],
      ['{ items: [{ a: 1 }] }', /`items` must be a list of strings/],
      ['{ items: a }', /`items` must be a list of strings/],
      ['{ items_file: [l.txt] }', /`items_file` must be a path string/],
      ['{ items: [a], as: [APP] }', /`as` must be a variable name/],
      ['[a, b]', /foreach on 'qa-fan' must be an object/],
      ['just-text', /foreach on 'qa-fan' must be an object/],
    ] as const) {
      expect(() => fan(foreach, true), foreach).toThrow(message);
      const parsed = parsePortalPipelineFile(file(foreach));
      expect(parsed.workflows, foreach).toEqual({});
      expect(parsed.warnings?.[0], foreach).toMatch(message);
    }
  });
});

describe('a malformed foreach in a file with other things in it', () => {
  const raw = `
version: 1
actions:
  qa-fan: { run: node item.js }
  publish: { run: node publish.js }
workflows:
  ci:
    steps:
      - { action: qa-fan, foreach: { items: "a,b" } }
      - { action: qa-fan, foreach: { items: [a], as: [x] } }
      - { action: publish, needs: [qa-fan] }
  good:
    steps:
      - { action: publish }
`;

  it('keeps every action and the other workflows, and says what it left out', () => {
    const parsed = parsePortalPipelineFile(raw);

    expect(Object.keys(parsed.actions!)).toEqual(['qa-fan', 'publish']);
    expect(Object.keys(parsed.workflows!)).toEqual(['good']);
    expect(Object.keys(parsed.skippedWorkflows!)).toEqual(['ci']);
    // One per workflow, naming the workflow, the action and the problem.
    expect(parsed.warnings).toHaveLength(1);
    expect(parsed.warnings?.[0]).toMatch(
      /Workflow "ci": foreach on 'qa-fan': `items` must be a list of strings/
    );
  });

  it('says the release and the other foreach workflows are blocked too', () => {
    expect(parsePortalPipelineFile(raw).warnings?.[0]).toMatch(
      /The workflow is left out, and until it is fixed releases and the file's other foreach workflows cannot run either\.$/
    );
  });

  it('carries the warning into the catalog and puts no default in the bad workflow place', () => {
    const catalog = resolveCatalogFromFileContent(nodeProfile(), raw);

    expect(catalog.warnings.some((w) => w.includes('Workflow "ci"'))).toBe(true);
    expect(catalog.actions.map((a) => a.id)).toEqual(
      expect.arrayContaining(['qa-fan', 'publish', 'install', 'test'])
    );
    // The profile has a default `ci`; the file's own `ci` is the one the user meant.
    expect(catalog.workflows.map((w) => w.id)).toEqual(['good']);
  });

  it('strict mode (doctor verify) still throws', () => {
    expect(() => parsePortalPipelineFile(raw, true)).toThrow(/Workflow "ci": foreach on 'qa-fan'/);
  });

  it('adds no warnings or skipped list to a file with nothing wrong', () => {
    const parsed = parsePortalPipelineFile('version: 1\nactions:\n  a: { run: echo }\n');

    expect(parsed).not.toHaveProperty('warnings');
    expect(parsed).not.toHaveProperty('skippedWorkflows');
  });
});

describe('defaults follow package.json scripts (QA-140/154)', () => {
  const ids = (p: ProjectAutomationProfile) => buildDefaultActions(p).map((a) => a.id);

  it('no test script -> no Test action, CI skipped', () => {
    const p = nodeProfile({ scripts: { dev: 'next dev', build: 'next build' } });
    expect(ids(p)).toEqual(['install', 'dev', 'build']);
    expect(buildDefaultWorkflows(buildDefaultActions(p))).toHaveLength(0);
  });

  it('real dev script wins over metadata start command', () => {
    const p = nodeProfile({ scripts: { dev: 'next dev' }, startCommand: 'pnpm run start' });
    expect(buildDefaultActions(p).find((a) => a.id === 'dev')?.command).toBe('pnpm dev');
  });

  it('no package.json -> no npm defaults', () => {
    expect(ids(nodeProfile({ scripts: null }))).toEqual([]);
  });
});

describe('package.json probing and edge cases', () => {
  const ids = (p: ProjectAutomationProfile) => buildDefaultActions(p).map((a) => a.id);
  const catalogIds = async () =>
    (await resolveDirectoryCatalog('D:/x', { skipFileLoad: true })).actions.map((a) => a.id);

  it('BOM package.json still yields defaults', async () => {
    read.mockResolvedValueOnce('﻿{"scripts":{"build":"x"}}');
    expect(await catalogIds()).toEqual(['install', 'build']);
  });

  it('read error is not "no package.json"; confirmed-missing is', async () => {
    read.mockRejectedValueOnce(new Error('ipc broke'));
    expect((await catalogIds()).length).toBeGreaterThan(2);
    read.mockRejectedValueOnce(new Error('read package.json: os error 2'));
    expect(await catalogIds()).toEqual([]);
  });

  it('placeholder test script -> no Test, no CI', () => {
    const p = nodeProfile({
      scripts: { build: 'b', test: 'echo "Error: no test specified" && exit 1' },
    });
    expect(ids(p)).not.toContain('test');
    expect(buildDefaultWorkflows(buildDefaultActions(p))).toHaveLength(0);
  });

  it('start-only -> npm start', () => {
    const p = nodeProfile({ packageManager: 'npm', scripts: { start: 'node .' } });
    expect(buildDefaultActions(p).find((a) => a.id === 'dev')?.command).toBe('npm start');
  });
});

describe('Typecheck row (QA-207)', () => {
  const typecheck = (p: ProjectAutomationProfile) =>
    buildDefaultActions(p).find((a) => a.id === 'typecheck')?.command;

  it("the project's own typecheck script wins, whatever the framework", () => {
    expect(typecheck(nodeProfile({ scripts: { typecheck: 'tsc -p tsconfig.app.json' } }))).toBe(
      'pnpm run typecheck'
    );
    expect(
      typecheck(nodeProfile({ scripts: { 'type-check': 'vue-tsc' }, packageManager: 'npm' }))
    ).toBe('npm run type-check');
    expect(
      typecheck(
        nodeProfile({
          frameworks: ['Svelte'],
          scripts: { typecheck: 'svelte-check' },
          tscChecksRoot: true,
        })
      )
    ).toBe('pnpm run typecheck');
  });

  it('bare tsc --noEmit only where it is a real check of the root', () => {
    expect(typecheck(nodeProfile({ tscChecksRoot: true }))).toBe('pnpm exec tsc --noEmit');
    // Not probed, or probed and no root tsconfig / local typescript / only a solution tsconfig.
    expect(typecheck(nodeProfile())).toBeUndefined();
    expect(typecheck(nodeProfile({ tscChecksRoot: false }))).toBeUndefined();
  });

  it('Svelte, Vue and Angular have their own checker, so no bare tsc', () => {
    for (const framework of ['Svelte', 'Vue', 'Angular']) {
      expect(
        typecheck(nodeProfile({ frameworks: [framework, 'Tauri'], tscChecksRoot: true }))
      ).toBeUndefined();
    }
  });

  it('Expo gets expo export and expo lint although package.json has no such scripts', () => {
    const p = nodeProfile({
      frameworks: ['React', 'Expo'],
      scripts: { start: 'expo start', android: 'expo start --android' },
      tscChecksRoot: true,
    });
    const commands = Object.fromEntries(buildDefaultActions(p).map((a) => [a.id, a.command]));
    expect(commands.build).toBe('pnpm exec expo export');
    expect(commands.lint).toBe('pnpm exec expo lint');
    expect(commands.typecheck).toBe('pnpm exec tsc --noEmit');
  });

  it('an Expo app that defines build or lint scripts gets those, not the expo commands', () => {
    const p = nodeProfile({
      frameworks: ['React', 'Expo'],
      scripts: { start: 'expo start', build: 'eas build', lint: 'eslint .' },
    });
    const commands = Object.fromEntries(buildDefaultActions(p).map((a) => [a.id, a.command]));
    expect(commands.build).toBe('pnpm build');
    expect(commands.lint).toBe('pnpm lint');
  });
});

describe('root probe for the Typecheck row (QA-207)', () => {
  const pkg = (deps: object) => JSON.stringify({ scripts: { start: 'x' }, ...deps });
  const typecheck = async (...files: (string | Error)[]) => {
    for (const f of files) {
      if (f instanceof Error) read.mockRejectedValueOnce(f);
      else read.mockResolvedValueOnce(f);
    }
    const catalog = await resolveDirectoryCatalog('D:/x', { skipFileLoad: true });
    return catalog.actions.find((a) => a.id === 'typecheck')?.command;
  };

  it('typescript listed and a tsconfig with files to check -> bare tsc', async () => {
    expect(
      await typecheck(pkg({ devDependencies: { typescript: '5' } }), '{ "include": ["src"], }')
    ).toBe('npx tsc --noEmit');
  });

  it('a solution-style tsconfig (files: [] and references) would check nothing -> no row', async () => {
    const solution = '{ // Vite\n "files": [], "references": [{ "path": "./tsconfig.app.json" }] }';
    expect(await typecheck(pkg({ devDependencies: { typescript: '5' } }), solution)).toBe(
      undefined
    );
  });

  it('no root tsconfig, or no typescript in package.json -> no row', async () => {
    expect(
      await typecheck(
        pkg({ devDependencies: { typescript: '5' } }),
        new Error('read tsconfig.json: os error 2')
      )
    ).toBe(undefined);
    // A JS root (a TS module of it does not count): `npx tsc` would fetch an unrelated package.
    expect(await typecheck(pkg({ dependencies: { react: '18' } }))).toBe(undefined);
  });
});
