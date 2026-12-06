/**
 * Pattern collector service for automatically recording learning events
 */

import { learningService, isIntensitySkip, isSecretSkip } from './learningService';
import { toast } from '$lib/utils/toast';
import { goto } from '$app/navigation';
import type { LearnPatternRequest, PatternType } from '$lib/domains/learning/types';
import { logger } from '$lib/domains/shared/services/logger';

const log = logger.createScoped('PatternCollector');

/** The choices a user made when setting a project up, as recorded for later reuse. */
export interface ProjectSetup {
  framework: string | null;
  packageManager: string | null;
  buildCommand?: string | null;
  startCommand?: string | null;
  devPort?: number | null;
}

/** Something added on a Settings page that Portal learns from. */
export type SettingsItemKind = 'framework' | 'language' | 'package_manager';

export interface SettingsItem {
  name: string;
  category: string;
}

/**
 * How each kind is filed. The Frameworks page reads `framework` patterns back for its
 * Recommended list; Languages and Package Managers read `config` patterns by data key.
 */
const SETTINGS_PATTERNS: Record<SettingsItemKind, PatternType> = {
  framework: 'framework',
  language: 'config',
  package_manager: 'config',
};

export class PatternCollector {
  private enabled = true;
  /** Commands typed with a leading space and not yet reported as run. */
  private unremembered = new Set<string>();

  /**
   * Told what was typed. A leading space is the shell's "do not remember this", and it is
   * gone by the time the command is learned (Portal trims, and bash reports it without).
   */
  noteTyped(typed: string): void {
    if (typed.startsWith(' ') && typed.trim()) this.unremembered.add(typed.trim());
  }

  /**
   * Enable or disable automatic pattern collection
   */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    log.info('Pattern collection', { enabled });
  }

  /**
   * The one gate every write to the learning store goes through: true when learning is
   * switched on. The saved setting is read each time, because a cached "on" would keep
   * recording after the user turned learning off. When the setting cannot be read it
   * fails closed: nothing is recorded, and the failure is logged.
   */
  async canCollect(): Promise<boolean> {
    if (!this.enabled) return false;
    try {
      return await learningService.getMLEnabled();
    } catch (error) {
      log.error('Could not read the learning setting, so nothing is recorded', error);
      return false;
    }
  }

  /**
   * learnPattern, tolerating the two deliberate refusals: richer pattern types below
   * "medium" intensity, and data holding a credential. Neither is a failure
   * (learningService logs them at debug). Returns which one, so the caller can tell the
   * user once; the write sequence carries on.
   */
  private async tryLearn(request: LearnPatternRequest): Promise<'intensity' | 'secret' | null> {
    try {
      await learningService.learnPattern(request);
    } catch (error) {
      if (isIntensitySkip(error)) return 'intensity';
      if (isSecretSkip(error)) return 'secret';
      log.error('Failed to learn pattern', { pattern_type: request.pattern_type, error });
    }
    return null;
  }

  /**
   * Collect command pattern (from terminal)
   */
  async collectCommandPattern(typed: string, success: boolean, context?: string): Promise<void> {
    const command = typed.trim();
    // Taken off the list even when nothing is learned, so it covers this one run.
    const unremembered = this.unremembered.delete(command) || typed.startsWith(' ');
    if (unremembered || !command || !(await this.canCollect())) return;

    try {
      // Learn the command pattern
      await learningService.learnPattern({
        pattern_type: 'command',
        pattern_data: { command },
        context,
      });

      // Record the event
      await learningService.recordEvent({
        event_type: 'command_executed',
        event_data: { command },
        outcome: success ? 'success' : 'failure',
        context,
      });

      log.debug('Command pattern collected', { command, success, context });
    } catch (error) {
      // The command text stays out of the log: it is what was refused.
      if (isSecretSkip(error)) log.info('A command holding a credential was not learned');
      else log.error('Failed to collect command pattern', error);
    }
  }

  /**
   * Collect project setup pattern
   */
  async collectProjectSetupPattern(setup: ProjectSetup, context?: string): Promise<void> {
    if (!(await this.canCollect())) return;

    const { framework, packageManager, buildCommand, startCommand, devPort } = setup;

    // One notice per submit, however many writes were refused.
    const skipped = new Set<'intensity' | 'secret'>();
    const learn = async (request: LearnPatternRequest) => {
      const why = await this.tryLearn(request);
      if (why) skipped.add(why);
    };

    try {
      await learn({
        pattern_type: 'framework',
        pattern_data: {
          framework,
          package_manager: packageManager,
        },
        context,
      });

      // One config pattern per field, so a vote only ever lands on the field it is about
      // and each field competes only with alternatives for that same field. These are
      // what the next project's form reads back to prefill its commands and port.
      const fields: [string, string | number | null | undefined][] = [
        ['build_command', buildCommand],
        ['start_command', startCommand],
        ['dev_port', devPort],
      ];
      // Also carries the `package_manager` key the settings page's "Recommended" list ranks on.
      if (packageManager) {
        await learn({
          pattern_type: 'config',
          pattern_data: {
            field: 'package_manager',
            value: packageManager,
            package_manager: packageManager,
          },
          context,
        });
      }
      for (const [field, value] of fields) {
        if (value === null || value === undefined || value === '') continue;
        await learn({
          pattern_type: 'config',
          pattern_data: { field, value },
          context,
        });
      }

      try {
        await learningService.recordEvent({
          event_type: 'project_created',
          event_data: {
            framework,
            package_manager: packageManager,
            build_command: buildCommand ?? null,
            start_command: startCommand ?? null,
            dev_port: devPort ?? null,
          },
          outcome: 'success',
          context,
        });
      } catch (error) {
        if (!isSecretSkip(error)) throw error;
        skipped.add('secret');
      }

      if (skipped.has('intensity')) {
        toast.show('Learning is off for project setups at the current ML intensity', {
          description:
            'This project was saved, but its setup was not remembered. Raise the intensity to Medium or higher in Learning settings.',
          action: { label: 'Open settings', onClick: () => void goto('/settings/learning') },
        });
      }
      if (skipped.has('secret')) {
        toast.show('Part of this setup was not remembered', {
          description: 'It looks like it holds a password or token. The project itself was saved.',
        });
      }

      log.debug('Project setup pattern collected', { framework, packageManager, context });
    } catch (error) {
      log.error('Failed to collect project setup pattern', error);
    }
  }

  /**
   * Collect frameworks, languages or package managers added on a Settings page. Their
   * Recommended lists rank on these. Behind the same gate as every other write, so
   * learning Off records nothing here either.
   */
  async collectSettingsItems(kind: SettingsItemKind, items: SettingsItem[]): Promise<void> {
    if (items.length === 0) return;
    if (!(await this.canCollect())) return;

    for (const item of items) {
      await this.tryLearn({
        pattern_type: SETTINGS_PATTERNS[kind],
        pattern_data: { [kind]: item.name, category: item.category },
        context: `category_${item.category.toLowerCase().replace(/\s+/g, '_')}`,
      });
    }
  }

  /**
   * Collect SDK preference
   */
  async collectSDKPreference(sdkType: string, version: string, context?: string): Promise<void> {
    if (!(await this.canCollect())) return;

    try {
      await learningService.learnPreference({
        preference_type: 'sdk_version',
        context: context || `sdk_${sdkType}`,
        preference_value: {
          sdk_type: sdkType,
          version,
        },
        learned_from: 'user_selection',
      });

      log.debug('SDK preference collected', {
        sdk_type: sdkType,
        version,
        context,
      });
    } catch (error) {
      log.error('Failed to collect SDK preference', error);
    }
  }

  /**
   * Collect suggestion feedback
   */
  async collectSuggestionFeedback(patternId: number, accepted: boolean): Promise<void> {
    if (!(await this.canCollect())) return;

    try {
      await learningService.recordPatternOutcome(patternId, accepted);

      await learningService.recordEvent({
        event_type: accepted ? 'suggestion_accepted' : 'suggestion_rejected',
        event_data: { pattern_id: patternId },
        outcome: accepted ? 'success' : 'failure',
      });

      log.debug('Suggestion feedback collected', {
        pattern_id: patternId,
        accepted,
      });
    } catch (error) {
      log.error('Failed to collect suggestion feedback', error);
    }
  }

  /**
   * Collect workflow pattern
   */
  async collectWorkflowPattern(
    workflow: string[],
    success: boolean,
    context?: string
  ): Promise<void> {
    if (!(await this.canCollect())) return;

    try {
      await learningService.learnPattern({
        pattern_type: 'workflow',
        pattern_data: { workflow },
        context,
      });

      await learningService.recordEvent({
        event_type: 'command_executed',
        event_data: { workflow },
        outcome: success ? 'success' : 'failure',
        context,
      });

      log.debug('Workflow pattern collected', { workflow, success, context });
    } catch (error) {
      log.error('Failed to collect workflow pattern', error);
    }
  }
}

export const patternCollector = new PatternCollector();
