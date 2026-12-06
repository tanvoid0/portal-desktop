/**
 * Plain-language descriptions of what the learning loop stored, so the dashboard reads
 * "Projects using npm usually start with “npm run dev”" instead of `{ "field": "start_command" }`.
 *
 * Only things that actually drive behaviour are described as being used. What reads a
 * pattern back today: the New Project form (config patterns per stack context) and the
 * "Recommended" lists on the Frameworks, Languages and Package Managers settings pages.
 * Terminal commands are recorded but nothing reads them, and nothing records workflows or
 * code patterns yet.
 */
import type {
  CleanupStats,
  ForgetSummary,
  LearnedPattern,
  LearningEvent,
} from '$lib/domains/learning';

export interface ParsedContext {
  framework: string | null;
  packageManager: string | null;
  project: string | null;
  /** Settings-page patterns are filed under `category_<name>`. */
  category: string | null;
}

export interface PatternView {
  /** One readable sentence about what was learned. */
  summary: string;
  /** Extra scope when the summary does not already carry it, e.g. a settings category. */
  appliesTo: string | null;
  /** Where Portal uses it, or null when nothing reads it back. */
  usedFor: string | null;
}

export interface EventView {
  summary: string;
}

export type ConfidenceLevel = 'high' | 'medium' | 'low';

const PREFILL = 'Pre-fills the New Project form';

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const words = (s: string): string => s.replace(/_/g, ' ').trim();
const quote = (s: string): string => `“${s}”`;

function titleize(s: string): string {
  const w = words(s);
  return w.charAt(0).toUpperCase() + w.slice(1);
}

/** How a kind of pattern is named in the Learned list's filter and on each row's tag. */
const KIND_LABELS: Record<string, string> = {
  config: 'Project setup',
  framework: 'Frameworks',
  language: 'Languages',
  package_manager: 'Package managers',
  command: 'Terminal commands',
  workflow: 'Workflows',
  code: 'Code',
};

export function kindLabel(kind: string): string {
  return KIND_LABELS[kind] ?? titleize(kind);
}

/**
 * The filter group (and row tag) of a pattern, from what it describes rather than only the
 * stored kind. Languages and package managers added in Settings are filed as `config`, so
 * going by the kind alone listed them under "Project setup" and split Languages in two.
 */
export function patternGroup(pattern: LearnedPattern): string {
  const kind: string = pattern.pattern_type;
  const data = pattern.pattern_data ?? {};
  // A project-setup row names the field it is about; one added in Settings has a category.
  if (kind !== 'config' || str(data.field) || !str(data.category)) return kind;
  if (str(data.package_manager)) return 'package_manager';
  if (str(data.language)) return 'language';
  return kind;
}

/** Split a learned context (`fw_next.js_pm_pnpm`, `pm_npm`, `category_web`, `global`). */
export function parseContext(context: string | null | undefined): ParsedContext {
  const out: ParsedContext = {
    framework: null,
    packageManager: null,
    project: null,
    category: null,
  };
  if (!context || context === 'global') return out;

  if (context.startsWith('category_')) {
    out.category = words(context.slice('category_'.length)) || null;
    return out;
  }

  let rest = context;
  const proj = rest.match(/(?:^|_)proj_(.+)$/);
  if (proj && proj.index !== undefined) {
    out.project = words(proj[1]);
    rest = rest.slice(0, proj.index);
  }
  const pm = rest.match(/(?:^|_)pm_(.+)$/);
  if (pm && pm.index !== undefined) {
    out.packageManager = pm[1];
    rest = rest.slice(0, pm.index);
  }
  const fw = rest.match(/^fw_(.+)$/);
  if (fw) out.framework = words(fw[1]);
  return out;
}

/** "Projects built with next.js and pnpm", "Projects using npm", or "Projects". */
export function describeStack(ctx: ParsedContext): string {
  const { framework, packageManager } = ctx;
  if (framework && packageManager) return `Projects built with ${framework} and ${packageManager}`;
  if (framework) return `Projects built with ${framework}`;
  if (packageManager) return `Projects using ${packageManager}`;
  return 'Projects';
}

function describeConfig(data: Record<string, unknown>, ctx: ParsedContext): PatternView {
  const field = str(data.field);
  const value = data.value;
  const scope = describeStack(ctx);

  if (field) {
    const text = str(value) ?? (num(value) !== null ? String(num(value)) : null);
    if (text !== null) {
      if (field === 'build_command') {
        return {
          summary: `${scope} usually build with ${quote(text)}`,
          appliesTo: null,
          usedFor: PREFILL,
        };
      }
      if (field === 'start_command') {
        return {
          summary: `${scope} usually start with ${quote(text)}`,
          appliesTo: null,
          usedFor: PREFILL,
        };
      }
      if (field === 'dev_port') {
        return {
          summary: `${scope} usually run the dev server on port ${text}`,
          appliesTo: null,
          usedFor: PREFILL,
        };
      }
      if (field === 'package_manager') {
        return {
          summary: ctx.framework
            ? `Projects built with ${ctx.framework} usually use ${text}`
            : `You usually pick ${text} for new projects`,
          appliesTo: null,
          usedFor: 'Ranks the “Recommended” list on Settings > Package Managers',
        };
      }
      return { summary: `${titleize(field)}: ${quote(text)}`, appliesTo: scope, usedFor: null };
    }
  }

  // Added on a settings page: { package_manager | language, category }. The category tells
  // them apart from a legacy whole-setup entry, which also carries a package_manager.
  const pm = str(data.package_manager);
  if (pm && str(data.category)) {
    return {
      summary: `You added the ${pm} package manager`,
      appliesTo: ctx.category ? `Category: ${ctx.category}` : null,
      usedFor: 'Ranks the “Recommended” list on Settings > Package Managers',
    };
  }
  const language = str(data.language);
  if (language && str(data.category)) {
    return {
      summary: `You added the ${language} language`,
      appliesTo: ctx.category ? `Category: ${ctx.category}` : null,
      usedFor: 'Ranks the “Recommended” list on Settings > Languages',
    };
  }

  // Older versions stored a whole setup as one entry.
  const parts: string[] = [];
  const fw = str(data.framework);
  if (fw) parts.push(fw);
  const legacyPm = str(data.package_manager);
  if (legacyPm) parts.push(legacyPm);
  const build = str(data.build_command);
  if (build) parts.push(`build ${quote(build)}`);
  const start = str(data.start_command);
  if (start) parts.push(`start ${quote(start)}`);
  const port = num(data.dev_port);
  if (port !== null) parts.push(`port ${port}`);
  if (parts.length > 0) {
    return {
      summary: `A saved project setup: ${parts.join(', ')}`,
      appliesTo: scope,
      usedFor: PREFILL,
    };
  }

  return { summary: 'A project setting', appliesTo: scope, usedFor: null };
}

function describeFramework(data: Record<string, unknown>, ctx: ParsedContext): PatternView {
  const framework = str(data.framework);
  const recommended = 'Ranks the “Recommended” list on Settings > Frameworks';

  // Added on the Frameworks settings page: { framework, category }.
  if (framework && str(data.category)) {
    return {
      summary: `You added the ${framework} framework`,
      appliesTo: ctx.category ? `Category: ${ctx.category}` : null,
      usedFor: recommended,
    };
  }

  // A project saved from the New Project form: { framework, package_manager }.
  const pm = str(data.package_manager);
  return {
    summary: `A project was created with ${framework ?? 'no detected framework'} and ${pm ?? 'no package manager'}`,
    appliesTo: null,
    usedFor: framework ? recommended : null,
  };
}

/**
 * A language filed under its own `language` kind. Current versions file languages added
 * in Settings as `config`, so these rows are older ones. The Languages page asks for
 * `config` patterns only, so nothing reads a `language` row back.
 */
function describeLanguage(data: Record<string, unknown>, ctx: ParsedContext): PatternView {
  const language = str(data.language);
  return {
    summary: language ? `You added the ${language} language` : 'A language was added',
    appliesTo: ctx.category ? `Category: ${ctx.category}` : null,
    usedFor: null,
  };
}

/** What a learned pattern says, in words. */
export function describePattern(pattern: LearnedPattern): PatternView {
  const data = pattern.pattern_data ?? {};
  const ctx = parseContext(pattern.context);
  // Stored rows can carry a kind that `PatternType` no longer lists (`language`).
  const kind: string = pattern.pattern_type;

  switch (kind) {
    case 'config':
      return describeConfig(data, ctx);
    case 'framework':
      return describeFramework(data, ctx);
    case 'language':
      return describeLanguage(data, ctx);
    case 'command': {
      const command = str(data.command);
      return {
        summary: command ? `You ran ${quote(command)} in the Terminal` : 'A Terminal command',
        appliesTo: null,
        usedFor: null,
      };
    }
    case 'workflow': {
      const steps = Array.isArray(data.workflow)
        ? data.workflow.filter((s): s is string => typeof s === 'string')
        : [];
      return {
        summary: steps.length > 0 ? `A workflow: ${steps.join(' → ')}` : 'A workflow',
        appliesTo: null,
        usedFor: null,
      };
    }
    default:
      return { summary: titleize(kind), appliesTo: null, usedFor: null };
  }
}

/** What a recorded event says, in words. */
export function describeEvent(event: LearningEvent): EventView {
  const data = event.event_data ?? {};

  switch (event.event_type) {
    case 'project_created': {
      const fw = str(data.framework);
      const pm = str(data.package_manager);
      return {
        summary: `Created a project with ${fw ?? 'no detected framework'} and ${pm ?? 'no package manager'}`,
      };
    }
    case 'command_executed': {
      const command = str(data.command);
      if (command) return { summary: `Ran ${quote(command)} in the Terminal` };
      return { summary: 'Ran a workflow in the Terminal' };
    }
    case 'suggestion_accepted':
      return { summary: 'Kept a value Portal suggested' };
    case 'suggestion_rejected':
      return { summary: 'Changed a value Portal suggested' };
    default:
      return { summary: titleize(event.event_type) };
  }
}

/** Confidence is the share of times a pattern was kept rather than overridden. */
export function confidenceLevel(successRate: number): ConfidenceLevel {
  if (successRate >= 0.8) return 'high';
  if (successRate >= 0.5) return 'medium';
  return 'low';
}

export function confidenceLabel(successRate: number): string {
  const level = confidenceLevel(successRate);
  const name = level.charAt(0).toUpperCase() + level.slice(1);
  return `${name} confidence (${Math.round(successRate * 100)}%)`;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const entries = (n: number): string => plural(n, 'activity entry', 'activity entries');

/** What "Clean Up" says it did. A merged duplicate is not forgotten: one copy is still there. */
export function cleanedText({
  patterns_deleted,
  patterns_consolidated,
  events_deleted,
}: Omit<CleanupStats, 'errors'>): string {
  const removed = [
    patterns_deleted && plural(patterns_deleted, 'learned item', 'learned items'),
    events_deleted && entries(events_deleted),
  ].filter(Boolean);
  const parts = [
    removed.length > 0 && `Removed ${removed.join(' and ')}`,
    patterns_consolidated && `Merged ${plural(patterns_consolidated, 'duplicate', 'duplicates')}`,
  ].filter(Boolean);
  return parts.join('. ') || 'There was nothing to clean up';
}

/** Under the "Forgotten" toast: what went with the item, and what "Forget this" leaves. */
export function forgottenOneText(events: number): string {
  const kept = 'Terminal command history is not touched.';
  return events > 0 ? `Also removed ${entries(events)} holding it. ${kept}` : kept;
}

/** What "Forget everything" says it removed. */
export function forgottenText({ patterns, events, preferences }: ForgetSummary): string {
  const parts = [
    patterns && plural(patterns, 'learned item', 'learned items'),
    events && entries(events),
    preferences && plural(preferences, 'learned preference', 'learned preferences'),
  ].filter(Boolean);
  return parts.length > 0 ? `Forgot ${parts.join(', ')}` : 'There was nothing to forget';
}

export function timesSeen(frequency: number): string {
  return frequency === 1 ? 'Seen once' : `Seen ${frequency} times`;
}
