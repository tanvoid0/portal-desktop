/**
 * Turn a non-zero Action run into a structured, classified failure event — the
 * input the Pipeline-Doctor reasons about. Pure functions; no I/O.
 */

import { isJsPackageManager } from '$lib/domains/projects/utils/packageManager';
import { toTerminalText } from './runOutput';
import type {
  ActionFailure,
  ActionFailureKind,
  ActionRunResult,
  ActionSource,
  ActionStepResult,
  UnifiedAction,
  UnifiedWorkflow,
} from './types';

const OUTPUT_TAIL_MAX = 8 * 1024;

function tail(text: string, max = OUTPUT_TAIL_MAX): string {
  return text.length <= max ? text : text.slice(text.length - max);
}

/** The step that actually failed (prefer one with diagnostic detail). */
function failingStep(result: ActionRunResult): ActionStepResult | undefined {
  const failed = result.steps.filter((s) => s.status === 'failed');
  return failed.find((s) => s.error || s.output || s.exitCode != null) ?? failed[0];
}

interface Classification {
  kind: ActionFailureKind;
  hint?: string;
}

/**
 * Code-side, first-match-wins classification. Cheap, deterministic triage that
 * runs before any agent is spawned: a known `environment` failure never costs a
 * doctor run, it just shows a hint.
 */
export function classifyFailure(text: string, exitCode?: number | null): Classification {
  // Whitespace collapsed so a policy message pnpm wraps across lines still matches.
  const t = text.toLowerCase().replace(/\s+/g, ' ');

  // Environment: the machine or its policy is wrong — not the pipeline, not the
  // app. No agent can fix this from inside the repo (see QA-129).
  if (
    t.includes('lockfile contains entries that the active policies reject') ||
    t.includes('confirmmodulespurge') ||
    t.includes('err_pnpm_lockfile_config_mismatch')
  ) {
    return {
      kind: 'environment',
      hint: "Package-manager preflight failed: pnpm's lockfile policy rejected this project before the command ran. Switch this project's package manager to npm in the Actions panel, or run `pnpm clean --lockfile` then `pnpm install`.",
    };
  }

  // Pipeline: the command itself is wrong or missing — the action is mapped to a
  // script that doesn't exist. exit 127 (POSIX) / 9009 (Windows) == "not found".
  if (
    /err_pnpm_no_script|missing script|command not found|is not recognized as an internal or external command|no such file or directory/i.test(
      text
    ) ||
    exitCode === 127 ||
    exitCode === 9009
  ) {
    return {
      kind: 'pipeline',
      hint: 'The command does not exist in this project — the action is likely mapped to the wrong script.',
    };
  }

  // Everything else (test/lint/build failures, stack traces) is probably app
  // code, or unclassifiable — let an agent decide.
  return { kind: 'unknown' };
}

const PREFLIGHT_LINE =
  /ERR_PNPM_|lockfile|polic(?:y|ies)|CI environment variable|confirmModulesPurge|pnpm (?:clean|install)/i;
const PREFLIGHT_MAX_LINES = 10;
const PREFLIGHT_FALLBACK_LINES = 8;

/**
 * The few lines of an `environment` failure's output that say why the package
 * manager refused to run — shown beside the hint so the user sees the real text,
 * not just our paraphrase. Empty for any other kind of failure.
 */
export function preflightExcerpt(failure: Pick<ActionFailure, 'kind' | 'outputTail'>): string {
  if (failure.kind !== 'environment') return '';
  const lines = failure.outputTail
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const relevant = [...new Set(lines.filter((l) => PREFLIGHT_LINE.test(l)))];
  const picked =
    relevant.length > 0
      ? relevant.slice(0, PREFLIGHT_MAX_LINES)
      : lines.slice(-PREFLIGHT_FALLBACK_LINES);
  return picked.join('\n');
}

export interface PackageManagerSwitch {
  to: 'npm';
  reason: string;
}

type PreflightFailure = Pick<ActionFailure, 'kind' | 'outputTail' | 'command'>;

function isPnpmPreflight(failure: PreflightFailure): boolean {
  if (failure.kind !== 'environment') return false;
  return /pnpm/i.test(failure.outputTail) || /^\s*pnpm\b/i.test(failure.command ?? '');
}

/**
 * Whether pinning npm changes the command that ran; undefined when that cannot be
 * told. A default (`local`) action is asked directly: `npmCommand` is the same action
 * built with npm (`npmDefaultCommand`). It matches what ran when the project's command
 * was taken literally (`pnpm --filter web build`). File and custom commands run as
 * written unless they read `${PACKAGE_MANAGER}`.
 */
function followsPin(
  source: ActionSource,
  command: string | undefined,
  npmCommand: string | undefined
): boolean | undefined {
  if (command?.includes('${PACKAGE_MANAGER}')) return true;
  if (source !== 'local') return false;
  return command && npmCommand ? command !== npmCommand : undefined;
}

/**
 * Source of the catalog entry behind a failed step. A fanned-out node is not in the
 * catalog: its id is `<action id>:<item>`, so it takes its action's source.
 */
export function failedActionSource(
  actions: ReadonlyArray<Pick<UnifiedAction, 'id' | 'source'>>,
  actionId: string
): ActionSource | undefined {
  return catalogEntry(actions, actionId)?.action.source;
}

/** The catalog action `actionId` names, and for a fanned-out node the item it runs for. */
function catalogEntry<T extends Pick<UnifiedAction, 'id'>>(
  actions: ReadonlyArray<T>,
  actionId: string
): { action: T; item?: string } | undefined {
  const exact = actions.find((a) => a.id === actionId);
  if (exact) return { action: exact };
  // Longest first: `test:unit:web` is an item of `test:unit`, not of `test`.
  const parent = actions
    .filter((a) => actionId.startsWith(`${a.id}:`))
    .sort((a, b) => b.id.length - a.id.length)[0];
  return parent && { action: parent, item: actionId.slice(parent.id.length + 1) };
}

// A line that opens with the failure itself, not a line that merely mentions one ("0 failed").
const STRONG_ERROR_LINE =
  /^(?:FAIL\b|ERROR\b|FATAL\b|fatal:|panic\b|error(?:\[|:|\s)|[A-Za-z]*Error\b|npm (?:ERR!|error)|[✗✖×])/i;
const ERROR_WORD = /\b(?:errors?|fail(?:ed|ure|ures)?|fatal|panic|exception)\b|ERR_/i;
// The runner's own first line of a failed run's error; a caller shows the exit code itself.
const EXIT_CODE_LINE = /^Exit code -?\d+$/;

/**
 * The line of a failed run's output that says what went wrong: the first that opens
 * with FAIL / error / an `XError`, else the first that mentions one, else the last.
 * npm's `npm warn` lines and the runner's "Exit code N" line are noise. Empty for
 * empty output, so a step that exits non-zero and prints nothing repeats nothing.
 */
export function firstErrorLine(output: string, max = 140): string {
  const lines = toTerminalText(output)
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^npm warn\b/i.test(l) && !EXIT_CODE_LINE.test(l));
  const line =
    lines.find((l) => STRONG_ERROR_LINE.test(l)) ??
    lines.find((l) => ERROR_WORD.test(l)) ??
    lines.at(-1) ??
    '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/**
 * What a failed run said, in one line for a toast or a row: the exit code, then the
 * line of output that names the failure. Never the output itself.
 */
export function failureLine(result: ActionRunResult): string {
  const step = result.steps.find((s) => s.error) ?? result.steps.find((s) => s.status === 'failed');
  const exit = step?.exitCode != null ? `Exit code ${step.exitCode}` : '';
  const what = firstErrorLine(result.failure?.outputTail ?? step?.error ?? '');
  return [exit, what].filter(Boolean).join(' · ') || 'Action run finished with errors';
}

export interface FailureSummary {
  /** "CI failed at Test (exit 1)": which run, which step, how it ended. */
  title: string;
  /** The line of output that names the failure; empty when there was none. */
  line: string;
}

/**
 * The failure card's heading: names the workflow (or action) that was run and the
 * step that broke, by their catalog names (ids until the catalog has loaded).
 */
export function summarizeFailure(
  failure: Pick<ActionFailure, 'actionId' | 'target' | 'exitCode' | 'outputTail'>,
  actions: ReadonlyArray<Pick<UnifiedAction, 'id' | 'name'>>,
  workflows: ReadonlyArray<Pick<UnifiedWorkflow, 'id' | 'name'>>
): FailureSummary {
  const found = catalogEntry(actions, failure.actionId);
  const step = found
    ? found.item
      ? `${found.action.name} (${found.item})`
      : found.action.name
    : failure.actionId;
  const { target } = failure;
  const workflow = typeof target === 'string' ? workflows.find((w) => w.id === target) : undefined;
  const ran = Array.isArray(target)
    ? `${target.length} actions`
    : (workflow?.name ?? catalogEntry(actions, target)?.action.name ?? target);
  // Running one action by itself: the step is the whole run, also when it fanned out and
  // one of its nodes (`<action id>:<item>`) is what failed.
  const own =
    typeof target === 'string' &&
    (target === failure.actionId ||
      ran === step ||
      (!workflow && failure.actionId.startsWith(`${target}:`)));
  const what = own ? `${step} failed` : `${ran} failed at ${step}`;
  const exit = failure.exitCode != null ? ` (exit ${failure.exitCode})` : '';
  return { title: what + exit, line: firstErrorLine(failure.outputTail) };
}

export interface HintPart {
  text: string;
  /** Between backticks: a command or file name, shown as code. */
  code: boolean;
}

/** A hint's text split at its `backticks`, so the card can show commands as code (QA-332). */
export function hintParts(hint: string): HintPart[] {
  return hint
    .split(/`([^`]+)`/)
    .map((text, i) => ({ text, code: i % 2 === 1 }))
    .filter((p) => p.text);
}

/**
 * The one-click way out of a package-manager preflight failure: run this
 * project's Actions with npm. Null when the failure is not the pnpm preflight,
 * the switch would not change the command (hard-coded, or its source is unknown),
 * or the project already runs with npm (or is not a JS project at all).
 */
export function suggestPackageManagerSwitch(
  failure: PreflightFailure,
  currentPm: string,
  source: ActionSource | undefined,
  npmCommand?: string
): PackageManagerSwitch | null {
  if (!isPnpmPreflight(failure)) return null;
  if (!source || !followsPin(source, failure.command, npmCommand)) return null;
  // npm: nothing to change. Not a JS manager: the pin is ignored there.
  if (!isJsPackageManager(currentPm) || currentPm.trim().toLowerCase() === 'npm') return null;
  return {
    to: 'npm',
    reason:
      "pnpm's lockfile-policy preflight rejected this project before the action ran. Running its Actions with npm skips that check.",
  };
}

/**
 * Replaces the "switch to npm" hint when switching cannot help because the command
 * is written out in the pipeline file, a custom action or the project's own command.
 * Null otherwise.
 */
export function hardCodedCommandHint(
  failure: PreflightFailure,
  source: ActionSource | undefined,
  npmCommand?: string
): string | null {
  if (source !== 'file' && source !== 'custom' && source !== 'local') return null;
  if (!isPnpmPreflight(failure)) return null;
  if (followsPin(source, failure.command, npmCommand) !== false) return null;
  const where = {
    file: '`.portal/pipeline.yml`',
    custom: 'the custom action',
    local: "the project's own build/start/test command",
  }[source];
  return `Package-manager preflight failed: pnpm's lockfile policy rejected this project before the command ran. The command is hard-coded in ${where}, so changing the package manager will not change it: edit it there, or run \`pnpm clean --lockfile\` then \`pnpm install\`.`;
}

/** Build a failure event from a run result, or null when the run succeeded. */
export function toFailure(result: ActionRunResult): ActionFailure | null {
  // A run the user stopped is not a failure to diagnose.
  if (result.success || result.steps.some((s) => s.status === 'cancelled')) return null;
  const step = failingStep(result);
  if (!step) return null;

  const outputTail = tail([step.output, step.error].filter(Boolean).join('\n').trim());
  const { kind, hint } = classifyFailure(outputTail, step.exitCode);

  return {
    executionId: step.executionId,
    actionId: step.actionId,
    runner: step.runner,
    command: step.command,
    exitCode: step.exitCode,
    outputTail,
    cwd: result.cwd,
    target: result.target,
    kind,
    hint,
  };
}
