/**
 * Smart default local actions + workflows from project metadata.
 * No DB rows required — ephemeral catalog entries.
 */

import { normalizePackageScriptCommand } from '$lib/domains/projects/pipelines/services/frameworkStarterService';
import { effectivePackageManager } from '$lib/domains/projects/utils/packageManager';
import type { ProjectAutomationProfile, UnifiedAction, UnifiedWorkflow } from './types';

function formatPmScript(pm: string, script: 'build' | 'dev' | 'test' | 'install' | 'lint'): string {
  if (script === 'install') return `${pm} install`;
  if (pm === 'npm') return `npm run ${script}`;
  return `${pm} ${script}`;
}

function resolveScriptCommand(
  profile: ProjectAutomationProfile,
  script: 'build' | 'dev' | 'test' | 'install' | 'lint',
  explicit?: string
): string {
  const pm = profile.packageManager;
  if (script === 'lint') {
    return explicit?.trim() || formatPmScript(pm, 'lint');
  }
  if (explicit?.trim()) {
    return normalizePackageScriptCommand(pm, explicit, script);
  }
  return formatPmScript(pm, script);
}

/** Node-like ecosystems that use package.json scripts */
function isNodeLike(profile: ProjectAutomationProfile): boolean {
  const pm = profile.packageManager;
  if (['npm', 'yarn', 'pnpm', 'bun'].includes(pm)) return true;
  const fw = [...profile.frameworks, profile.framework ?? ''].map((f) => f.toLowerCase());
  return fw.some((f) =>
    [
      'react',
      'next.js',
      'nextjs',
      'vue',
      'vue.js',
      'svelte',
      'angular',
      'nuxt',
      'node.js',
      'nodejs',
      'express',
      'electron',
      'tauri',
    ].includes(f)
  );
}

function frameworkNames(profile: ProjectAutomationProfile): string[] {
  return [...profile.frameworks, profile.framework ?? ''].map((f) => f.toLowerCase());
}

/** Expo / React Native apps have no build/lint package.json scripts. */
function isExpoLike(profile: ProjectAutomationProfile): boolean {
  const cmds = `${profile.startCommand ?? ''} ${profile.buildCommand ?? ''}`.toLowerCase();
  return (
    /\bexpo\b/.test(cmds) ||
    frameworkNames(profile).some((f) => f.includes('expo') || f === 'react native')
  );
}

/** Frameworks whose own checker (svelte-check, vue-tsc, ng build) is the typecheck, not bare `tsc`. */
const OWN_TYPECHECKER = ['svelte', 'sveltekit', 'vue', 'vue.js', 'nuxt', 'angular'];

/** The scripts a project names its own typecheck, in the order they are preferred. */
const TYPECHECK_SCRIPTS = ['typecheck', 'type-check'];

/**
 * The Typecheck command: the project's own script when it has one, else bare `tsc --noEmit`, only
 * where that is a real check of the root (`tscChecksRoot`, probed from package.json and
 * tsconfig.json: a JS root, no tsconfig, no local `typescript` or a solution-style tsconfig would
 * each run a false green or fetch the unrelated `tsc` package).
 */
function typecheckCommand(profile: ProjectAutomationProfile): string | undefined {
  const script = TYPECHECK_SCRIPTS.find((name) => profile.scripts?.[name]?.trim());
  if (script) return `${profile.packageManager} run ${script}`;
  if (!profile.tscChecksRoot || frameworkNames(profile).some((f) => OWN_TYPECHECKER.includes(f))) {
    return undefined;
  }
  return pmExec(profile.packageManager, 'tsc --noEmit');
}

function pmExec(pm: string, bin: string): string {
  if (pm === 'pnpm') return `pnpm exec ${bin}`;
  if (pm === 'yarn') return `yarn ${bin}`;
  if (pm === 'bun') return `bunx ${bin}`;
  return `npx ${bin}`;
}

function isRustLike(profile: ProjectAutomationProfile): boolean {
  const pm = profile.packageManager;
  if (pm === 'cargo') return true;
  return [...profile.frameworks, profile.framework ?? '']
    .map((f) => f.toLowerCase())
    .some((f) => f === 'rust' || f === 'tauri');
}

/**
 * Build default local actions for a project profile.
 * Prefer build/start/test commands from metadata over generics.
 */
export function buildDefaultActions(profile: ProjectAutomationProfile): UnifiedAction[] {
  const actions: UnifiedAction[] = [];

  if (isRustLike(profile) && !isNodeLike(profile)) {
    actions.push(
      {
        id: 'install',
        name: 'Fetch Dependencies',
        description: 'cargo fetch',
        source: 'local',
        runner: 'local',
        category: 'install',
        command: 'cargo fetch',
      },
      {
        id: 'build',
        name: 'Build',
        description: 'cargo build',
        source: 'local',
        runner: 'local',
        category: 'build',
        command: profile.buildCommand?.trim() || 'cargo build',
      },
      {
        id: 'test',
        name: 'Test',
        description: 'cargo test',
        source: 'local',
        runner: 'local',
        category: 'test',
        command: profile.testCommand?.trim() || 'cargo test',
      },
      {
        id: 'dev',
        name: 'Run',
        description: 'cargo run',
        source: 'local',
        runner: 'local',
        category: 'dev',
        command: profile.startCommand?.trim() || 'cargo run',
        longRunning: true,
      }
    );
  } else {
    // Default: Node / generic package-manager projects
    const expo = isExpoLike(profile);
    // QA-140/154: offer a script action only when package.json defines it (undefined = unprobed).
    const sc = profile.scripts;
    if (sc === null) return [];
    const has = (s: string) => sc === undefined || !!sc[s]?.trim();
    // npm init's placeholder test script only prints an error (mirrors stack.rs).
    const hasTest = sc === undefined || (has('test') && !sc['test'].includes('no test specified'));
    actions.push({
      id: 'install',
      name: 'Install Dependencies',
      description: 'Install project dependencies',
      source: 'local',
      runner: 'local',
      category: 'install',
      command: resolveScriptCommand(profile, 'install'),
    });

    // A real `dev` script beats a metadata start command (`next start` needs a prior build).
    if (has('dev') || has('start')) {
      actions.push({
        id: 'dev',
        name: 'Dev Server',
        description: 'Start the development server',
        source: 'local',
        runner: 'local',
        category: 'dev',
        command: sc?.dev?.trim()
          ? resolveScriptCommand(profile, 'dev')
          : sc?.start?.trim()
            ? `${profile.packageManager} start`
            : resolveScriptCommand(profile, 'dev', profile.startCommand),
        longRunning: true,
      });
    }

    // An Expo app has no such scripts to start with; one it does define is what it wants run.
    const expoBuild = expo && !sc?.build?.trim();
    const expoLint = expo && !sc?.lint?.trim();

    if (expoBuild || has('build'))
      actions.push({
        id: 'build',
        name: 'Build',
        description: 'Create a production build',
        source: 'local',
        runner: 'local',
        category: 'build',
        command: expoBuild
          ? pmExec(profile.packageManager, 'expo export')
          : resolveScriptCommand(profile, 'build', profile.buildCommand),
      });

    if (hasTest)
      actions.push({
        id: 'test',
        name: 'Test',
        description: 'Run the test suite',
        source: 'local',
        runner: 'local',
        category: 'test',
        command: resolveScriptCommand(profile, 'test', profile.testCommand),
      });

    if (expoLint || has('lint'))
      actions.push({
        id: 'lint',
        name: 'Lint',
        description: 'Run the linter',
        source: 'local',
        runner: 'local',
        category: 'lint',
        command: expoLint
          ? pmExec(profile.packageManager, 'expo lint')
          : resolveScriptCommand(profile, 'lint'),
      });

    const typecheck = typecheckCommand(profile);
    if (typecheck) {
      actions.push({
        id: 'typecheck',
        name: 'Typecheck',
        description: 'Type-check the project',
        source: 'local',
        runner: 'local',
        category: 'lint',
        command: typecheck,
      });
    }
  }

  // `${PROJECT_PATH}` etc. stay in: the backend fills them, quoted for the shell.
  return actions;
}

/**
 * What default action `actionId` would run if npm were pinned; undefined when the
 * profile builds no such action.
 */
export function npmDefaultCommand(
  profile: ProjectAutomationProfile,
  actionId: string
): string | undefined {
  // The pin is ignored outside the JS managers, so a cargo project stays as it is.
  const packageManager = effectivePackageManager('npm', profile.packageManager);
  return buildDefaultActions({ ...profile, packageManager }).find((a) => a.id === actionId)
    ?.command;
}

/** Default local workflows composed from default actions */
export function buildDefaultWorkflows(actions: UnifiedAction[]): UnifiedWorkflow[] {
  const ids = new Set(actions.map((a) => a.id));
  const workflows: UnifiedWorkflow[] = [];

  if (ids.has('install') && ids.has('test') && ids.has('build')) {
    workflows.push({
      id: 'ci',
      name: 'CI',
      description: 'Install → Test → Build',
      source: 'local',
      runner: 'local',
      steps: [
        { action: 'install' },
        { action: 'test', needs: ['install'] },
        { action: 'build', needs: ['test'] },
      ],
    });
  }

  return workflows;
}
