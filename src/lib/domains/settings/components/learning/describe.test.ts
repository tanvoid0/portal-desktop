import { describe, expect, it } from 'vitest';
import type { LearnedPattern, LearningEvent } from '$lib/domains/learning';
import {
  confidenceLabel,
  cleanedText,
  confidenceLevel,
  describeEvent,
  describePattern,
  forgottenOneText,
  forgottenText,
  kindLabel,
  parseContext,
  patternGroup,
  timesSeen,
} from './describe';

function pattern(over: Partial<LearnedPattern>): LearnedPattern {
  return {
    id: 1,
    pattern_type: 'config',
    pattern_data: {},
    context: null,
    frequency: 1,
    last_used: null,
    success_rate: 1,
    created_at: '2026-12-01T00:00:00Z',
    ...over,
  };
}

describe('parseContext', () => {
  it('reads framework and package manager', () => {
    expect(parseContext('fw_next.js_pm_pnpm')).toMatchObject({
      framework: 'next.js',
      packageManager: 'pnpm',
    });
  });

  it('keeps multi-word frameworks together', () => {
    expect(parseContext('fw_react_native_pm_npm')).toMatchObject({
      framework: 'react native',
      packageManager: 'npm',
    });
  });

  it('reads a package manager on its own', () => {
    expect(parseContext('pm_npm')).toMatchObject({ framework: null, packageManager: 'npm' });
  });

  it('reads a settings category', () => {
    expect(parseContext('category_build_tools').category).toBe('build tools');
  });

  it('treats global and empty as no scope', () => {
    expect(parseContext('global')).toEqual(parseContext(null));
    expect(parseContext('global').packageManager).toBeNull();
  });

  it('reads a trailing project', () => {
    expect(parseContext('fw_react_pm_npm_proj_my_app')).toMatchObject({
      framework: 'react',
      packageManager: 'npm',
      project: 'my app',
    });
  });
});

describe('describePattern', () => {
  it('says what a start command setting means', () => {
    const v = describePattern(
      pattern({ pattern_data: { field: 'start_command', value: 'npm run dev' }, context: 'pm_npm' })
    );
    expect(v.summary).toBe('Projects using npm usually start with “npm run dev”');
    expect(v.usedFor).toBe('Pre-fills the New Project form');
  });

  it('says what a dev port setting means', () => {
    const v = describePattern(
      pattern({
        pattern_data: { field: 'dev_port', value: 5173 },
        context: 'fw_svelte_pm_pnpm',
      })
    );
    expect(v.summary).toBe(
      'Projects built with svelte and pnpm usually run the dev server on port 5173'
    );
  });

  it('describes a legacy whole-setup entry without JSON', () => {
    const v = describePattern(
      pattern({
        pattern_data: { framework: 'react', package_manager: 'npm', start_command: 'npm start' },
        context: 'fw_react_pm_npm',
      })
    );
    expect(v.summary).toContain('react');
    expect(v.summary).toContain('start “npm start”');
    expect(v.summary).not.toContain('{');
  });

  it('tells a package manager added in settings from a legacy setup', () => {
    const added = describePattern(
      pattern({
        pattern_data: { package_manager: 'pnpm', category: 'Node' },
        context: 'category_node',
      })
    );
    expect(added.summary).toBe('You added the pnpm package manager');
    expect(added.usedFor).toContain('Package Managers');
  });

  it('describes a framework added in settings and where it is used', () => {
    const v = describePattern(
      pattern({
        pattern_type: 'framework',
        pattern_data: { framework: 'Svelte', category: 'Web' },
        context: 'category_web',
      })
    );
    expect(v.summary).toBe('You added the Svelte framework');
    expect(v.appliesTo).toBe('Category: web');
    expect(v.usedFor).toContain('Recommended');
  });

  it('says a setup with no framework is not used for suggestions', () => {
    const v = describePattern(
      pattern({
        pattern_type: 'framework',
        pattern_data: { framework: null, package_manager: 'npm' },
        context: 'pm_npm',
      })
    );
    expect(v.summary).toBe('A project was created with no detected framework and npm');
    expect(v.usedFor).toBeNull();
  });

  it('describes a Terminal command and says nothing reads it back', () => {
    const v = describePattern(
      pattern({ pattern_type: 'command', pattern_data: { command: 'tell me a joke' } })
    );
    expect(v.summary).toBe('You ran “tell me a joke” in the Terminal');
    expect(v.usedFor).toBeNull();
  });

  it('names the language in a language row instead of printing just "Language"', () => {
    const v = describePattern(
      pattern({
        pattern_type: 'language' as LearnedPattern['pattern_type'],
        pattern_data: { category: 'Backend', language: 'Ruby' },
        context: 'category_backend',
      })
    );
    expect(v.summary).toBe('You added the Ruby language');
    expect(v.appliesTo).toBe('Category: backend');
    // The Languages page only reads `config` patterns back, so a `language` row is not used.
    expect(v.usedFor).toBeNull();
  });

  it('still reads a language row that lost its name', () => {
    const v = describePattern(
      pattern({ pattern_type: 'language' as LearnedPattern['pattern_type'], pattern_data: {} })
    );
    expect(v.summary).toBe('A language was added');
  });

  it('describes a language added in settings (filed as config) the same way', () => {
    const v = describePattern(
      pattern({
        pattern_data: { language: 'Ruby', category: 'Backend' },
        context: 'category_backend',
      })
    );
    expect(v.summary).toBe('You added the Ruby language');
    expect(v.usedFor).toContain('Languages');
  });

  it('never throws on an unknown shape', () => {
    expect(describePattern(pattern({ pattern_data: { whatever: 1 } })).summary).toBe(
      'A project setting'
    );
  });
});

describe('kindLabel', () => {
  it('spells every kind the way the filter and the row tag show it', () => {
    expect(kindLabel('language')).toBe('Languages');
    expect(kindLabel('framework')).toBe('Frameworks');
    expect(kindLabel('command')).toBe('Terminal commands');
    expect(kindLabel('config')).toBe('Project setup');
  });

  it('title-cases a kind it has no name for instead of printing it raw', () => {
    expect(kindLabel('sdk_version')).toBe('Sdk version');
  });
});

describe('patternGroup', () => {
  const settings = (data: Record<string, unknown>) =>
    patternGroup(pattern({ pattern_data: data, context: 'category_web' }));

  it('files a language added today with the older language rows', () => {
    const added = settings({ language: 'Rust', category: 'Systems' });
    const legacy = patternGroup(
      pattern({ pattern_type: 'language' as LearnedPattern['pattern_type'] })
    );
    expect(added).toBe('language');
    expect(legacy).toBe(added);
    expect(kindLabel(added)).toBe('Languages');
  });

  it('files a package manager added in Settings under Package managers', () => {
    const group = settings({ package_manager: 'pnpm', category: 'JavaScript' });
    expect(group).toBe('package_manager');
    expect(kindLabel(group)).toBe('Package managers');
  });

  it('keeps what a saved project taught under Project setup', () => {
    expect(settings({ field: 'package_manager', value: 'pnpm', package_manager: 'pnpm' })).toBe(
      'config'
    );
    expect(settings({ field: 'start_command', value: 'pnpm dev' })).toBe('config');
    // A legacy whole-setup entry carries a package manager but no settings category.
    expect(
      patternGroup(pattern({ pattern_data: { framework: 'next', package_manager: 'npm' } }))
    ).toBe('config');
  });

  it('leaves every other kind as it is stored', () => {
    expect(patternGroup(pattern({ pattern_type: 'framework' }))).toBe('framework');
    expect(patternGroup(pattern({ pattern_type: 'command' }))).toBe('command');
  });
});

describe('describeEvent', () => {
  const event = (over: Partial<LearningEvent>): LearningEvent => ({
    id: 1,
    event_type: 'command_executed',
    event_data: {},
    outcome: null,
    context: null,
    created_at: '2026-12-01T00:00:00Z',
    ...over,
  });

  it('describes a created project', () => {
    expect(
      describeEvent(
        event({
          event_type: 'project_created',
          event_data: { framework: null, package_manager: 'npm' },
        })
      ).summary
    ).toBe('Created a project with no detected framework and npm');
  });

  it('describes a Terminal command', () => {
    expect(describeEvent(event({ event_data: { command: 'ls' } })).summary).toBe(
      'Ran “ls” in the Terminal'
    );
  });
});

describe('forgottenText', () => {
  it('says what was removed, with singulars', () => {
    expect(forgottenText({ patterns: 12, events: 1, preferences: 0 })).toBe(
      'Forgot 12 learned items, 1 activity entry'
    );
  });

  it('does not claim a removal when there was nothing', () => {
    expect(forgottenText({ patterns: 0, events: 0, preferences: 0 })).toBe(
      'There was nothing to forget'
    );
  });
});

describe('cleanedText', () => {
  it('counts merged duplicates apart from removed items', () => {
    expect(cleanedText({ patterns_deleted: 1, events_deleted: 3, patterns_consolidated: 2 })).toBe(
      'Removed 1 learned item and 3 activity entries. Merged 2 duplicates'
    );
    expect(cleanedText({ patterns_deleted: 0, events_deleted: 0, patterns_consolidated: 1 })).toBe(
      'Merged 1 duplicate'
    );
    expect(cleanedText({ patterns_deleted: 0, events_deleted: 0, patterns_consolidated: 0 })).toBe(
      'There was nothing to clean up'
    );
  });
});

describe('forgottenOneText', () => {
  it('says what went with the item and what stays', () => {
    expect(forgottenOneText(1)).toBe(
      'Also removed 1 activity entry holding it. Terminal command history is not touched.'
    );
    expect(forgottenOneText(0)).toBe('Terminal command history is not touched.');
  });
});

describe('confidence', () => {
  it('buckets the success rate', () => {
    expect(confidenceLevel(1)).toBe('high');
    expect(confidenceLevel(0.6)).toBe('medium');
    expect(confidenceLevel(0.2)).toBe('low');
  });

  it('labels with a rounded percentage', () => {
    expect(confidenceLabel(0.666)).toBe('Medium confidence (67%)');
  });

  it('pluralises times seen', () => {
    expect(timesSeen(1)).toBe('Seen once');
    expect(timesSeen(3)).toBe('Seen 3 times');
  });
});
