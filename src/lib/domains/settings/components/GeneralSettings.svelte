<!--
	General Settings - Application preferences and general configuration
-->

<script lang="ts">
  import { Label } from '$lib/components/ui/label';
  import Select from '$lib/components/ui/select.svelte';
  import { Separator } from '$lib/components/ui/separator';
  import {
    SYSTEM_DATE_TIME_PREFS,
    formatDateTimeWith,
    formatDateWith,
    formatTimeWith,
    systemTimeZone,
    type DateStyle,
    type TimeFormat,
  } from '$lib/domains/shared/utils/dateTime';
  import { settingsService } from '../services/settingsService';
  import { mergeSettings } from '../utils/mergeSettings';
  import type { AppSettings } from '../types';
  import SettingsSection from './shared/SettingsSection.svelte';
  import SettingsSwitchRow from './shared/SettingsSwitchRow.svelte';

  interface Props {
    settings: AppSettings | null;
    onUpdate: (updates: Partial<AppSettings>) => void;
  }

  let { settings: settingsProp, onUpdate }: Props = $props();

  const settings = $derived(mergeSettings(settingsProp));

  // The preview shows the picks (even before Save) and ticks forward so it never goes stale.
  let now = $state(new Date());
  $effect(() => {
    const timer = setInterval(() => (now = new Date()), 30_000);
    return () => clearInterval(timer);
  });
  const preview = $derived(
    formatDateTimeWith(
      {
        timezone: settings.timezone,
        dateFormat: settings.dateFormat,
        timeFormat: settings.timeFormat,
      },
      now
    )
  );

  // Option labels carry a fixed example (9:10 PM UTC on 4 Dec 2026) so a style is recognised on sight.
  const sample = new Date(Date.UTC(2026, 11, 4, 21, 10));
  const sampleDate = (dateFormat: DateStyle) =>
    formatDateWith({ ...SYSTEM_DATE_TIME_PREFS, timezone: 'UTC', dateFormat }, sample);
  const sampleTime = (timeFormat: TimeFormat) =>
    formatTimeWith({ ...SYSTEM_DATE_TIME_PREFS, timezone: 'UTC', timeFormat }, sample);

  const dateStyleOptions = [
    { value: 'system', label: `Same as this computer (${sampleDate('system')})` },
    { value: 'iso', label: `Year-month-day (${sampleDate('iso')})` },
    { value: 'dmy', label: `Day/month/year (${sampleDate('dmy')})` },
    { value: 'mdy', label: `Month/day/year (${sampleDate('mdy')})` },
    { value: 'long', label: `Month name (${sampleDate('long')})` },
  ];
  const timeFormatOptions = [
    { value: 'system', label: `Same as this computer (${sampleTime('system')})` },
    { value: '12h', label: `12-hour (${sampleTime('12h')})` },
    { value: '24h', label: `24-hour (${sampleTime('24h')})` },
  ];

  /** This computer's zone first, then every zone the runtime knows (UTC is not always listed). */
  function listTimezones(): string[] {
    const known =
      typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
    return known.includes('UTC') ? known : ['UTC', ...known];
  }
  const timezoneIds = listTimezones();
  const timezoneOptions = $derived.by(() => {
    const ids =
      timezoneIds.includes(settings.timezone) || settings.timezone === 'system'
        ? timezoneIds
        : [settings.timezone, ...timezoneIds];
    return [
      { value: 'system', label: `System (${systemTimeZone()})` },
      ...ids.map((id) => ({ value: id, label: id.replace(/_/g, ' ') })),
    ];
  });

  const availableLanguages = settingsService.getAvailableLanguages();

  type Group = 'startupBehavior' | 'notifications' | 'privacy' | 'updates';
  type Row = { group: Group; key: string; label: string; description?: string };

  const startupRows: Row[] = [
    {
      group: 'startupBehavior',
      key: 'openLastSession',
      label: 'Open Last Session',
      description: 'Automatically open the last session on startup',
    },
    {
      group: 'startupBehavior',
      key: 'restoreWindows',
      label: 'Restore Windows',
      description: 'Restore window positions and sizes',
    },
    {
      group: 'startupBehavior',
      key: 'showWelcomeScreen',
      label: 'Show Welcome Screen',
      description: 'Display welcome screen on first launch',
    },
    {
      group: 'startupBehavior',
      key: 'minimizeToTray',
      label: 'Minimize to Tray',
      description: 'Minimize to system tray instead of taskbar',
    },
  ];
  const privacyRows: Row[] = [
    {
      group: 'privacy',
      key: 'crashReports',
      label: 'Send Crash Reports',
      description: 'Automatically send crash reports to help improve the app',
    },
    {
      group: 'privacy',
      key: 'analytics',
      label: 'Analytics',
      description: 'Share usage analytics to improve features',
    },
  ];

  function flag(group: Group, key: string): boolean {
    return (settings[group] as unknown as Record<string, boolean> | undefined)?.[key] ?? false;
  }

  function toggle(group: Group, key: string) {
    onUpdate({ [group]: { ...settings[group], [key]: !flag(group, key) } });
  }
</script>

{#snippet rows(list: Row[])}
  {#each list as r (r.key)}
    <SettingsSwitchRow
      id={r.key}
      label={r.label}
      description={r.description}
      checked={flag(r.group, r.key)}
      onToggle={() => toggle(r.group, r.key)}
    />
  {/each}
{/snippet}

<div class="space-y-6">
  <SettingsSection title="Appearance" description="Configure the look and feel of the application">
    <div class="space-y-2">
      <Label for="language">Language</Label>
      <Select
        defaultValue={settings.language}
        options={availableLanguages.map((l) => ({
          value: l.id,
          label: `${l.name} (${l.native})`,
        }))}
        onSelect={(value) => onUpdate({ language: value })}
        placeholder="Select language"
      />
    </div>

    <div class="space-y-2">
      <Label for="timezone">Timezone</Label>
      <Select
        id="timezone"
        defaultValue={settings.timezone}
        options={timezoneOptions}
        onSelect={(value) => onUpdate({ timezone: value })}
        placeholder="Select timezone"
      />
    </div>

    <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div class="space-y-2">
        <Label for="dateFormat">Date style</Label>
        <Select
          id="dateFormat"
          defaultValue={settings.dateFormat}
          options={dateStyleOptions}
          onSelect={(value) => onUpdate({ dateFormat: value as DateStyle })}
          placeholder="Select date style"
        />
      </div>

      <div class="space-y-2">
        <Label for="timeFormat">Time format</Label>
        <Select
          id="timeFormat"
          defaultValue={settings.timeFormat}
          options={timeFormatOptions}
          onSelect={(value) => onUpdate({ timeFormat: value as TimeFormat })}
          placeholder="Select time format"
        />
      </div>
    </div>

    <p class="text-sm text-muted-foreground">
      Preview: <span class="font-medium text-foreground">{preview}</span>
    </p>
  </SettingsSection>

  <SettingsSection title="Startup Behavior" description="Configure how the application starts">
    {@render rows(startupRows)}
  </SettingsSection>

  <SettingsSection title="Notifications" description="Configure notification preferences">
    <SettingsSwitchRow
      id="notificationsEnabled"
      label="Enable Notifications"
      description="Receive notifications from the application"
      checked={flag('notifications', 'enabled')}
      onToggle={() => toggle('notifications', 'enabled')}
    />

    <Separator />

    <div class="space-y-3">
      {#each [{ key: 'desktopNotifications', label: 'Desktop Notifications' }, { key: 'soundEnabled', label: 'Sound Notifications' }] as r (r.key)}
        <SettingsSwitchRow
          id={r.key}
          label={r.label}
          checked={flag('notifications', r.key)}
          disabled={!flag('notifications', 'enabled')}
          onToggle={() => toggle('notifications', r.key)}
        />
      {/each}
    </div>
  </SettingsSection>

  <SettingsSection title="Privacy" description="Configure privacy and data collection settings">
    {@render rows(privacyRows)}
  </SettingsSection>

  <SettingsSection title="Updates" description="Configure automatic update behavior">
    <SettingsSwitchRow
      id="autoCheck"
      label="Auto-check for Updates"
      description="Automatically check for updates"
      checked={flag('updates', 'autoCheck')}
      onToggle={() => toggle('updates', 'autoCheck')}
    />
    <SettingsSwitchRow
      id="notifyOnUpdate"
      label="Notify on Update"
      description="Show notification when updates are available"
      checked={flag('updates', 'notifyOnUpdate')}
      disabled={!flag('updates', 'autoCheck')}
      onToggle={() => toggle('updates', 'notifyOnUpdate')}
    />

    <div class="space-y-2">
      <Label for="updateChannel">Update Channel</Label>
      <Select
        defaultValue={settings.updates?.channel || 'stable'}
        options={['stable', 'beta', 'alpha']}
        onSelect={(value) =>
          onUpdate({
            updates: {
              ...settings.updates,
              channel: value as 'stable' | 'beta' | 'alpha',
            },
          })}
        placeholder="Select channel"
      />
    </div>
  </SettingsSection>
</div>
