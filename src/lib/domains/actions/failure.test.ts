import { describe, expect, it } from 'vitest';
import {
  classifyFailure,
  failedActionSource,
  hardCodedCommandHint,
  preflightExcerpt,
  suggestPackageManagerSwitch,
  toFailure,
} from './failure';
import type { ActionFailure, ActionRunResult, ActionStepResult } from './types';

function result(step: Partial<ActionStepResult>, success = false): ActionRunResult {
  return {
    success,
    cwd: 'D:/demo',
    target: step.actionId ?? 'build',
    steps: [
      {
        name: step.name ?? 'Build',
        actionId: step.actionId ?? 'build',
        runner: 'local',
        status: success ? 'success' : 'failed',
        ...step,
      },
    ],
  };
}

describe('classifyFailure', () => {
  it('flags a missing script as a pipeline failure', () => {
    const out = 'ERR_PNPM_NO_SCRIPT  Missing script: build';
    expect(classifyFailure(out, 1).kind).toBe('pipeline');
  });

  it('flags "not recognized" / exit 9009 as pipeline', () => {
    expect(
      classifyFailure("'expo' is not recognized as an internal or external command", 9009).kind
    ).toBe('pipeline');
    expect(classifyFailure('', 127).kind).toBe('pipeline');
  });

  it('flags the pnpm lockfile-policy rejection as environment', () => {
    const out =
      'ERR_PNPM_LOCKFILE_CONFIG_MISMATCH  The lockfile contains entries that the active policies reject';
    const c = classifyFailure(out, 1);
    expect(c.kind).toBe('environment');
    expect(c.hint).toMatch(/package manager|pnpm clean/i);
  });

  it('still matches the policy rejection when pnpm wraps it across lines', () => {
    const out = 'ERR_PNPM_X  The lockfile contains entries that the\n   active policies\n  reject';
    expect(classifyFailure(out, 1).kind).toBe('environment');
  });

  it('names the preflight and where to switch the package manager in the hint', () => {
    const c = classifyFailure('The lockfile contains entries that the active policies reject', 1);
    expect(c.hint).toMatch(/preflight/i);
    expect(c.hint).toMatch(/Actions panel/);
  });

  it('leaves an ordinary test failure unknown', () => {
    const out = 'FAIL src/todos.test.ts\n  ● expected 2 to equal 3';
    expect(classifyFailure(out, 1).kind).toBe('unknown');
  });
});

describe('toFailure', () => {
  it('returns null for a successful run', () => {
    expect(toFailure(result({}, true))).toBeNull();
  });

  it('builds a classified failure carrying the failing action id', () => {
    const f = toFailure(
      result({
        actionId: 'build',
        command: 'pnpm run build',
        exitCode: 1,
        error: 'ERR_PNPM_NO_SCRIPT  Missing script: build',
      })
    );
    expect(f).not.toBeNull();
    expect(f!.actionId).toBe('build');
    expect(f!.kind).toBe('pipeline');
    expect(f!.command).toBe('pnpm run build');
  });

  it('carries the environment hint for a lockfile-policy failure', () => {
    const f = toFailure(
      result({
        actionId: 'test',
        exitCode: 1,
        output: 'The lockfile contains entries that the active policies reject',
      })
    );
    expect(f!.kind).toBe('environment');
    expect(f!.hint).toBeTruthy();
  });

  it('truncates a huge output tail to ~8KB', () => {
    const f = toFailure(result({ exitCode: 1, output: 'x'.repeat(50_000) }));
    expect(f!.outputTail.length).toBeLessThanOrEqual(8 * 1024);
  });
});

const PREFLIGHT_OUTPUT = [
  '> demo@1.0.0 test D:\\demo',
  '',
  ' ERR_PNPM_LOCKFILE_CONFIG_MISMATCH  Cannot proceed with the frozen installation.',
  'The lockfile contains entries that the active policies reject.',
  'Run `pnpm clean --lockfile` and then `pnpm install`.',
  'Some unrelated progress line',
].join('\n');

function failure(partial: Partial<ActionFailure>): ActionFailure {
  return {
    actionId: 'test',
    runner: 'local',
    outputTail: '',
    cwd: 'D:/demo',
    target: 'test',
    kind: 'environment',
    ...partial,
  };
}

describe('preflightExcerpt', () => {
  it('keeps only the lines that explain the preflight failure', () => {
    const excerpt = preflightExcerpt(failure({ outputTail: PREFLIGHT_OUTPUT }));
    expect(excerpt).toContain('ERR_PNPM_LOCKFILE_CONFIG_MISMATCH');
    expect(excerpt).toContain('policies reject');
    expect(excerpt).toContain('pnpm clean --lockfile');
    expect(excerpt).not.toContain('unrelated');
    expect(excerpt).not.toContain('demo@1.0.0');
  });

  it('matches the non-TTY refusal that asks for CI=true', () => {
    const out = 'Aborted removal of modules directory.\nset the CI environment variable to "true"';
    expect(preflightExcerpt(failure({ outputTail: out }))).toContain('CI environment variable');
  });

  it('falls back to the last 8 non-empty lines when nothing matches', () => {
    const lines = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`);
    const excerpt = preflightExcerpt(failure({ outputTail: lines.join('\n\n') }));
    expect(excerpt.split('\n')).toEqual(lines.slice(-8));
  });

  it('is empty for failures that are not environment failures', () => {
    expect(preflightExcerpt(failure({ kind: 'unknown', outputTail: PREFLIGHT_OUTPUT }))).toBe('');
    expect(preflightExcerpt(failure({ kind: 'pipeline', outputTail: PREFLIGHT_OUTPUT }))).toBe('');
  });

  it('is empty for an empty tail', () => {
    expect(preflightExcerpt(failure({ outputTail: '' }))).toBe('');
  });
});

describe('suggestPackageManagerSwitch', () => {
  const preflight = failure({ outputTail: PREFLIGHT_OUTPUT, command: 'pnpm test' });

  it('offers npm for the pnpm preflight failure of a default action', () => {
    const s = suggestPackageManagerSwitch(preflight, 'pnpm', 'local');
    expect(s?.to).toBe('npm');
    expect(s?.reason).toMatch(/pnpm/i);
  });

  it('offers it from the command alone when the output never names pnpm', () => {
    const s = suggestPackageManagerSwitch(
      failure({ command: 'pnpm run test', outputTail: 'policies reject this lockfile' }),
      'pnpm',
      'local'
    );
    expect(s?.to).toBe('npm');
  });

  it('offers nothing for a command written out in the file or a custom action', () => {
    expect(suggestPackageManagerSwitch(preflight, 'pnpm', 'file')).toBeNull();
    expect(suggestPackageManagerSwitch(preflight, 'pnpm', 'custom')).toBeNull();
  });

  it('offers it for a file or custom command that reads ${PACKAGE_MANAGER}', () => {
    const templated = failure({
      outputTail: PREFLIGHT_OUTPUT,
      command: '${PACKAGE_MANAGER} test',
    });
    expect(suggestPackageManagerSwitch(templated, 'pnpm', 'file')?.to).toBe('npm');
    expect(suggestPackageManagerSwitch(templated, 'pnpm', 'custom')?.to).toBe('npm');
  });

  it('offers nothing when the source of the action is unknown', () => {
    expect(suggestPackageManagerSwitch(preflight, 'pnpm', undefined)).toBeNull();
  });

  it('offers nothing when the project already runs with npm', () => {
    expect(suggestPackageManagerSwitch(preflight, 'npm', 'local')).toBeNull();
    expect(suggestPackageManagerSwitch(preflight, ' NPM ', 'local')).toBeNull();
  });

  it('offers nothing on a project the pin does not apply to', () => {
    expect(suggestPackageManagerSwitch(preflight, 'cargo', 'local')).toBeNull();
  });

  it('offers nothing for failures that are not environment failures', () => {
    expect(
      suggestPackageManagerSwitch(
        failure({ kind: 'unknown', outputTail: 'pnpm test failed' }),
        'pnpm',
        'local'
      )
    ).toBeNull();
  });

  it('offers nothing when the environment failure is not pnpm', () => {
    expect(
      suggestPackageManagerSwitch(
        failure({ outputTail: 'disk full', command: 'yarn test' }),
        'yarn',
        'local'
      )
    ).toBeNull();
  });
});

describe('hardCodedCommandHint', () => {
  const preflight = failure({ outputTail: PREFLIGHT_OUTPUT, command: 'pnpm test' });

  it('says to edit the pipeline file for a file action', () => {
    const hint = hardCodedCommandHint(preflight, 'file');
    expect(hint).toMatch(/hard-coded in `\.portal\/pipeline\.yml`/);
    expect(hint).toMatch(/edit it there/);
    expect(hint).not.toMatch(/Switch this project/);
  });

  it('says to edit the custom action for a custom one', () => {
    expect(hardCodedCommandHint(preflight, 'custom')).toMatch(
      /hard-coded in the custom action.*edit it there/
    );
  });

  it('keeps the classified hint for a default or unknown action', () => {
    expect(hardCodedCommandHint(preflight, 'local')).toBeNull();
    expect(hardCodedCommandHint(preflight, undefined)).toBeNull();
  });

  it('keeps it when the command follows the pin, or the failure is something else', () => {
    expect(
      hardCodedCommandHint(
        failure({ outputTail: PREFLIGHT_OUTPUT, command: '${PACKAGE_MANAGER} test' }),
        'file'
      )
    ).toBeNull();
    expect(hardCodedCommandHint(failure({ kind: 'unknown' }), 'file')).toBeNull();
  });

  it('treats a default taken literally from the project command as hard-coded', () => {
    const literal = failure({
      outputTail: PREFLIGHT_OUTPUT,
      command: 'pnpm --filter web build',
    });
    expect(suggestPackageManagerSwitch(literal, 'pnpm', 'local')).toBeNull();
    expect(hardCodedCommandHint(literal, 'local')).toMatch(
      /hard-coded in the project's own build\/start\/test command/
    );
  });

  it('leaves the output excerpt as it was', () => {
    expect(preflightExcerpt(preflight)).toContain('ERR_PNPM_LOCKFILE_CONFIG_MISMATCH');
  });
});

describe('failedActionSource', () => {
  const actions = [
    { id: 'test', source: 'local' as const },
    { id: 'test:unit', source: 'file' as const },
    { id: 'qa-fan', source: 'file' as const },
    { id: 'db', source: 'custom' as const },
  ];

  it('reads the source of the catalog action', () => {
    expect(failedActionSource(actions, 'test')).toBe('local');
    expect(failedActionSource(actions, 'test:unit')).toBe('file');
    expect(failedActionSource(actions, 'db')).toBe('custom');
  });

  it('maps a fanned-out node id to its action, longest id first', () => {
    expect(failedActionSource(actions, 'qa-fan:alpha')).toBe('file');
    expect(failedActionSource(actions, 'test:unit:web')).toBe('file');
  });

  it('is unknown for an id the catalog does not have', () => {
    expect(failedActionSource(actions, 'ghost')).toBeUndefined();
    expect(failedActionSource(actions, 'testing')).toBeUndefined();
    expect(failedActionSource([], 'test')).toBeUndefined();
  });
});
