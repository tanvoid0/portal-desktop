/**
 * Pattern collector service for automatically recording learning events
 */

import { learningService, isIntensitySkip } from './learningService';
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
  private mlEnabled = true;

  /**
   * Enable or disable automatic pattern collection
   */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    log.info('Pattern collection', { enabled });
  }

  /**
   * Re-read the Learning switch from the saved setting
   */
  async updateMLEnabledState(): Promise<void> {
    try {
      this.mlEnabled = await learningService.getMLEnabled();
      log.debug('ML enabled state updated', { enabled: this.mlEnabled });
    } catch (error) {
      log.warn('Failed to check ML enabled state, assuming enabled', error);
      this.mlEnabled = true;
    }
  }

  /**
   * The one gate every write to the learning store goes through: true when learning is
   * switched on. The saved setting is read each time, because a cached "on" is never
   * re-checked and would keep recording after the user turned learning off.
   */
  async canCollect(): Promise<boolean> {
    if (!this.enabled) return false;
    await this.updateMLEnabledState();
    return this.mlEnabled;
  }

  /**
   * learnPattern, tolerating the ML intensity gate. Richer pattern types are refused
   * below "medium" intensity, which is the user's setting working as intended and not
   * a failure (learningService already logs it at debug). Returns true when skipped so
   * the caller can tell the user once; the write sequence carries on.
   */
  private async tryLearn(request: LearnPatternRequest): Promise<boolean> {
    try {
      await learningService.learnPattern(request);
      return false;
    } catch (error) {
      if (isIntensitySkip(error)) return true;
      log.error('Failed to learn pattern', { pattern_type: request.pattern_type, error });
      return false;
    }
  }

  /**
   * Collect command pattern (from terminal)
   */
  async collectCommandPattern(command: string, success: boolean, context?: string): Promise<void> {
    if (!(await this.canCollect())) return;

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
      log.error('Failed to collect command pattern', error);
    }
  }

  /**
   * Collect project setup pattern
   */
  async collectProjectSetupPattern(setup: ProjectSetup, context?: string): Promise<void> {
    if (!(await this.canCollect())) return;

    const { framework, packageManager, buildCommand, startCommand, devPort } = setup;

    // One notice per submit, however many writes the intensity gate refused.
    let skipped = false;
    const learn = async (request: LearnPatternRequest) => {
      if (await this.tryLearn(request)) skipped = true;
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

      if (skipped) {
        toast.show('Learning is off for project setups at the current ML intensity', {
          description:
            'This project was saved, but its setup was not remembered. Raise the intensity to Medium or higher in Learning settings.',
          action: { label: 'Open settings', onClick: () => void goto('/settings/learning') },
        });
      }

      log.debug('Project setup pattern collected', { ...setup, context });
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
