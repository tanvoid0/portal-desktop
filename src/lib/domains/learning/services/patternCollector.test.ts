import { beforeEach, describe, expect, it, vi } from 'vitest';

const learnPattern = vi.fn();
const getMLEnabled = vi.fn();

vi.mock('./learningService', () => ({
  learningService: {
    learnPattern: (...args: unknown[]) => learnPattern(...args),
    getMLEnabled: () => getMLEnabled(),
    recordEvent: vi.fn(),
  },
  isIntensitySkip: (error: unknown) =>
    String(error instanceof Error ? error.message : error).includes('not analyzed at current'),
  isSecretSkip: (error: unknown) => String(error).includes('holds a password or token'),
}));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$lib/utils/toast', () => ({ toast: { show: vi.fn() } }));
vi.mock('$lib/domains/shared/services/logger', () => {
  const scoped = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: { createScoped: () => scoped } };
});

const { PatternCollector } = await import('./patternCollector');

describe('PatternCollector learning switch', () => {
  beforeEach(() => {
    learnPattern.mockReset().mockResolvedValue(1);
    getMLEnabled.mockReset().mockResolvedValue(true);
  });

  it('records settings items while learning is on', async () => {
    await new PatternCollector().collectSettingsItems('language', [
      { name: 'Ruby', category: 'Backend' },
    ]);
    expect(learnPattern).toHaveBeenCalledWith({
      pattern_type: 'config',
      pattern_data: { language: 'Ruby', category: 'Backend' },
      context: 'category_backend',
    });
  });

  it('files frameworks and package managers under the kinds their pages read back', async () => {
    const collector = new PatternCollector();
    await collector.collectSettingsItems('framework', [{ name: 'Svelte', category: 'Web' }]);
    await collector.collectSettingsItems('package_manager', [{ name: 'pnpm', category: 'Node' }]);
    expect(learnPattern.mock.calls.map(([r]) => [r.pattern_type, r.pattern_data])).toEqual([
      ['framework', { framework: 'Svelte', category: 'Web' }],
      ['config', { package_manager: 'pnpm', category: 'Node' }],
    ]);
  });

  it('records nothing for settings items once learning is off', async () => {
    getMLEnabled.mockResolvedValue(false);
    await new PatternCollector().collectSettingsItems('framework', [
      { name: 'Svelte', category: 'Web' },
    ]);
    expect(learnPattern).not.toHaveBeenCalled();
  });

  it('notices learning being switched off after it had been on', async () => {
    const collector = new PatternCollector();
    expect(await collector.canCollect()).toBe(true);
    getMLEnabled.mockResolvedValue(false);
    expect(await collector.canCollect()).toBe(false);
    getMLEnabled.mockResolvedValue(true);
    expect(await collector.canCollect()).toBe(true);
  });

  it('records nothing for a Terminal command once learning is off', async () => {
    getMLEnabled.mockResolvedValue(false);
    await new PatternCollector().collectCommandPattern('ls', true);
    expect(learnPattern).not.toHaveBeenCalled();
  });

  it('records nothing when the saved learning setting cannot be read', async () => {
    getMLEnabled.mockRejectedValue(new Error('database is locked'));
    const collector = new PatternCollector();
    expect(await collector.canCollect()).toBe(false);
    await collector.collectSettingsItems('framework', [{ name: 'Svelte', category: 'Web' }]);
    await collector.collectCommandPattern('ls', true);
    await collector.collectProjectSetupPattern({ framework: 'svelte', packageManager: 'pnpm' });
    expect(learnPattern).not.toHaveBeenCalled();
  });

  it('records again once the setting can be read', async () => {
    const collector = new PatternCollector();
    getMLEnabled.mockRejectedValueOnce(new Error('database is locked'));
    expect(await collector.canCollect()).toBe(false);
    expect(await collector.canCollect()).toBe(true);
  });

  it('does not learn a command typed with a leading space', async () => {
    const collector = new PatternCollector();
    await collector.collectCommandPattern(' export A=1', true);
    // Typed with the space, reported or tracked without it.
    collector.noteTyped(' export B=2');
    await collector.collectCommandPattern('export B=2', true);
    expect(learnPattern).not.toHaveBeenCalled();

    // The note covers that one run.
    await collector.collectCommandPattern('export B=2', true);
    collector.noteTyped('ls ');
    await collector.collectCommandPattern('ls', true);
    expect(learnPattern.mock.calls.map(([r]) => r.pattern_data)).toEqual([
      { command: 'export B=2' },
      { command: 'ls' },
    ]);
  });

  it('keeps going when the ML intensity refuses a pattern kind', async () => {
    learnPattern.mockRejectedValueOnce(new Error('Pattern type not analyzed at current intensity'));
    await new PatternCollector().collectSettingsItems('framework', [
      { name: 'A', category: 'Web' },
      { name: 'B', category: 'Web' },
    ]);
    expect(learnPattern).toHaveBeenCalledTimes(2);
  });
});
