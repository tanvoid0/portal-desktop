import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '$lib/backend';
import { settingsService } from './settingsService';

vi.mock('$lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/backend')>()),
  invoke: vi.fn(),
}));

/** What the backend returns: snake_case, with whatever the date fields were saved as. */
function backendSettings(app: Record<string, unknown>) {
  return { id: 'settings', app, theme: {}, editor: {}, terminal: {} };
}

describe('settingsService date and time fields', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
  });

  it('reads the backend default (UTC, %Y-%m-%d, 24h) as system', async () => {
    vi.mocked(invoke).mockResolvedValue(
      backendSettings({ timezone: 'UTC', date_format: '%Y-%m-%d', time_format: '24h' })
    );
    const { app } = await settingsService.getSettings();
    expect([app.timezone, app.dateFormat, app.timeFormat]).toEqual(['system', 'system', 'system']);
  });

  it('keeps chosen presets and sends them back as stored', async () => {
    vi.mocked(invoke).mockResolvedValue(
      backendSettings({ timezone: 'Asia/Tokyo', date_format: 'dmy', time_format: '12h' })
    );
    const current = await settingsService.getSettings();
    expect([current.app.timezone, current.app.dateFormat, current.app.timeFormat]).toEqual([
      'Asia/Tokyo',
      'dmy',
      '12h',
    ]);

    await settingsService.saveSettings(current);
    const sent = vi.mocked(invoke).mock.calls.at(-1)?.[1] as {
      settings: { app: Record<string, unknown> };
    };
    expect(sent.settings.app).toMatchObject({
      timezone: 'Asia/Tokyo',
      date_format: 'dmy',
      time_format: '12h',
    });
  });

  it('reads missing fields as system', async () => {
    vi.mocked(invoke).mockResolvedValue(backendSettings({}));
    const { app } = await settingsService.getSettings();
    expect([app.timezone, app.dateFormat, app.timeFormat]).toEqual(['system', 'system', 'system']);
  });
});
