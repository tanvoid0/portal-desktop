import { describe, expect, it } from 'vitest';
import { buildDefaultActions, npmDefaultCommand } from './defaults';
import {
  classifyFailure,
  failedActionSource,
  failureLine,
  firstErrorLine,
  hardCodedCommandHint,
  hintParts,
  preflightExcerpt,
  suggestPackageManagerSwitch,
  summarizeFailure,
  toFailure,
} from './failure';
import type {
  ActionFailure,
  ActionRunResult,
  ActionStepResult,
  ProjectAutomationProfile,
} from './types';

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
    const s = suggestPackageManagerSwitch(preflight, 'pnpm', 'local', 'npm run test');
    expect(s?.to).toBe('npm');
    expect(s?.reason).toMatch(/pnpm/i);
  });

  it('offers it from the command alone when the output never names pnpm', () => {
    const s = suggestPackageManagerSwitch(
      failure({ command: 'pnpm run test', outputTail: 'policies reject this lockfile' }),
      'pnpm',
      'local',
      'npm run test'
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
    expect(suggestPackageManagerSwitch(preflight, 'pnpm', undefined, 'npm run test')).toBeNull();
  });

  it('offers nothing when the project already runs with npm', () => {
    expect(suggestPackageManagerSwitch(preflight, 'npm', 'local', 'npm run test')).toBeNull();
    expect(suggestPackageManagerSwitch(preflight, ' NPM ', 'local', 'npm run test')).toBeNull();
  });

  it('offers nothing on a project the pin does not apply to', () => {
    expect(suggestPackageManagerSwitch(preflight, 'cargo', 'local', 'npm run test')).toBeNull();
  });

  it('offers nothing for a default it cannot rebuild, and keeps the classified hint', () => {
    expect(suggestPackageManagerSwitch(preflight, 'pnpm', 'local')).toBeNull();
    expect(hardCodedCommandHint(preflight, 'local')).toBeNull();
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

  it('keeps the classified hint for a default npm would change, or an unknown action', () => {
    expect(hardCodedCommandHint(preflight, 'local', 'npm run test')).toBeNull();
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

  it('leaves the output excerpt as it was', () => {
    expect(preflightExcerpt(preflight)).toContain('ERR_PNPM_LOCKFILE_CONFIG_MISMATCH');
  });
});

describe('Switch to npm follows what npm would change in a default action', () => {
  function pnpm(over: Partial<ProjectAutomationProfile>): ProjectAutomationProfile {
    return { name: 'demo', path: 'D:/demo', packageManager: 'pnpm', frameworks: [], ...over };
  }

  /** The card's two answers for the failure of this profile's default action. */
  function answers(profile: ProjectAutomationProfile, id: string) {
    const command = buildDefaultActions(profile).find((a) => a.id === id)!.command!;
    const failed = failure({ actionId: id, command, outputTail: PREFLIGHT_OUTPUT });
    const npm = npmDefaultCommand(profile, id);
    return {
      command,
      offered: suggestPackageManagerSwitch(failed, 'pnpm', 'local', npm) !== null,
      hint: hardCodedCommandHint(failed, 'local', npm),
    };
  }

  const HARD_CODED = /hard-coded in the project's own build\/start\/test command/;

  it('offers it for the default test command', () => {
    expect(answers(pnpm({ scripts: { test: 'vitest' } }), 'test')).toEqual({
      command: 'pnpm test',
      offered: true,
      hint: null,
    });
  });

  it('offers it for `pnpm start` built from a package.json start script', () => {
    expect(answers(pnpm({ scripts: { start: 'node server.js' } }), 'dev')).toEqual({
      command: 'pnpm start',
      offered: true,
      hint: null,
    });
  });

  it('does not for a project command taken literally, and says it is hard-coded', () => {
    for (const [profile, id, command] of [
      [pnpm({ startCommand: 'pnpm run storybook' }), 'dev', 'pnpm run storybook'],
      [pnpm({ startCommand: 'pnpm start' }), 'dev', 'pnpm start'],
      [pnpm({ buildCommand: 'pnpm --filter web build' }), 'build', 'pnpm --filter web build'],
    ] as const) {
      const got = answers(profile, id);
      expect(got.command, command).toBe(command);
      expect(got.offered, command).toBe(false);
      expect(got.hint, command).toMatch(HARD_CODED);
    }
  });

  it('rebuilds nothing as npm for a project the pin does not apply to', () => {
    const cargo = pnpm({ packageManager: 'cargo', frameworks: ['Rust'] });
    expect(npmDefaultCommand(cargo, 'build')).toBe('cargo build');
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

const NPM_RUN =
  'npm warn Unknown env config "store-dir". This will stop working in the next major version of npm.\n' +
  '> qa-shop@1.0.0 test\n> node test.js\nrunning 2 tests\n' +
  'FAIL  total price includes tax\n  expected 120, got 100  (cart.js:14)\nok adds items to the cart\n' +
  'npm error code ELIFECYCLE\n';

describe('firstErrorLine', () => {
  it('skips npm warnings and banner lines to the FAIL line', () => {
    expect(firstErrorLine(NPM_RUN)).toBe('FAIL  total price includes tax');
  });

  it('prefers a line that opens with the failure over one that mentions "0 failed"', () => {
    expect(firstErrorLine('5 passed, 0 failed\nError: ENOENT: no such file')).toBe(
      'Error: ENOENT: no such file'
    );
    expect(firstErrorLine('TypeError: x is not a function')).toBe('TypeError: x is not a function');
  });

  it('falls back to a line that mentions a failure, then to the last line', () => {
    expect(firstErrorLine('building\nthe build has failed badly\nbye')).toBe(
      'the build has failed badly'
    );
    expect(firstErrorLine('one\ntwo\n')).toBe('two');
    expect(firstErrorLine('')).toBe('');
  });

  it('never answers with the runner\'s "Exit code N" line', () => {
    expect(firstErrorLine('Exit code 1')).toBe('');
    expect(firstErrorLine('Exit code -1\nbye')).toBe('bye');
  });

  it('strips colour codes and cuts a long line', () => {
    expect(firstErrorLine('\x1b[31mFAIL\x1b[0m a')).toBe('FAIL a');
    expect(firstErrorLine(`FAIL ${'x'.repeat(300)}`, 20)).toHaveLength(20);
  });
});

describe('failureLine', () => {
  it('is the exit code and the line that names the failure, not the output', () => {
    const r = result({ exitCode: 1, error: `Exit code 1\n${NPM_RUN}` });
    r.failure = toFailure(r) ?? undefined;
    expect(failureLine(r)).toBe('Exit code 1 · FAIL  total price includes tax');
  });

  it('has a plain fallback when nothing is known', () => {
    expect(failureLine(result({}))).toBe('Action run finished with errors');
  });

  it('does not say the exit code twice for a step that printed nothing', () => {
    const r = result({ exitCode: 1, error: 'Exit code 1' });
    r.failure = toFailure(r) ?? undefined;
    expect(failureLine(r)).toBe('Exit code 1');
  });
});

describe('summarizeFailure', () => {
  const actions = [
    { id: 'test', name: 'Test' },
    { id: 'qa-fan', name: 'Fan' },
  ];
  const workflows = [{ id: 'ci', name: 'CI' }];
  const base = { actionId: 'test', exitCode: 1, outputTail: NPM_RUN };

  it('names the workflow, the step and the exit code', () => {
    const s = summarizeFailure({ ...base, target: 'ci' }, actions, workflows);
    expect(s.title).toBe('CI failed at Test (exit 1)');
    expect(s.line).toBe('FAIL  total price includes tax');
  });

  it('is just the step when it was run by itself', () => {
    expect(summarizeFailure({ ...base, target: 'test' }, actions, workflows).title).toBe(
      'Test failed (exit 1)'
    );
  });

  it('names a fanned-out node by its item, and a list of actions by their count', () => {
    expect(
      summarizeFailure({ ...base, actionId: 'qa-fan:alpha', target: 'ci' }, actions, workflows)
        .title
    ).toBe('CI failed at Fan (alpha) (exit 1)');
    expect(summarizeFailure({ ...base, target: ['build', 'test'] }, actions, workflows).title).toBe(
      '2 actions failed at Test (exit 1)'
    );
  });

  it('names an action run by itself, also when one of its fanned-out nodes failed', () => {
    expect(
      summarizeFailure({ ...base, actionId: 'qa-fan:alpha', target: 'qa-fan' }, actions, workflows)
        .title
    ).toBe('Fan (alpha) failed (exit 1)');
    // A prefix of the id is not the action: `test` did not run `testing`.
    expect(
      summarizeFailure({ ...base, actionId: 'testing', target: 'test' }, actions, workflows).title
    ).toBe('Test failed at testing (exit 1)');
    // A workflow whose id begins an action's id is still a workflow.
    expect(
      summarizeFailure({ ...base, actionId: 'ci:lint', target: 'ci' }, actions, workflows).title
    ).toBe('CI failed at ci:lint (exit 1)');
  });

  it('has no line for a step that printed nothing, rather than the exit code again', () => {
    const s = summarizeFailure(
      { ...base, target: 'test', outputTail: 'Exit code 1' },
      actions,
      workflows
    );
    expect(s).toEqual({ title: 'Test failed (exit 1)', line: '' });
  });

  it('falls back to ids before the catalog has loaded, and omits an unknown exit code', () => {
    expect(summarizeFailure({ ...base, exitCode: null, target: 'ci' }, [], []).title).toBe(
      'ci failed at test'
    );
  });
});

describe('hintParts', () => {
  it('splits a hint at its backticks so commands can be shown as code', () => {
    expect(hintParts('edit it, or run `pnpm clean --lockfile` then `pnpm install`.')).toEqual([
      { text: 'edit it, or run ', code: false },
      { text: 'pnpm clean --lockfile', code: true },
      { text: ' then ', code: false },
      { text: 'pnpm install', code: true },
      { text: '.', code: false },
    ]);
  });

  it('leaves a hint without backticks whole', () => {
    expect(hintParts('plain')).toEqual([{ text: 'plain', code: false }]);
    expect(hintParts('')).toEqual([]);
  });

  it('leaves no backtick in any hint the classifier writes', () => {
    const hint = hardCodedCommandHint(
      { kind: 'environment', outputTail: 'pnpm lockfile', command: 'pnpm build' },
      'file'
    );
    expect(hint).toBeTruthy();
    expect(hintParts(hint ?? '').some((p) => p.text.includes('`'))).toBe(false);
  });
});
