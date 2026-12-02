/**
 * Pattern collector service for automatically recording learning events
 */

import { learningService } from './learningService';
import type { LearnPatternRequest } from '$lib/domains/learning/types';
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
   * Update ML enabled state (checked before collecting patterns)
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
   * Check if collection should proceed
   */
  private shouldCollect(): boolean {
    return this.enabled && this.mlEnabled;
  }

  /**
   * learnPattern, tolerating the ML intensity gate. Richer pattern types are refused
   * outright below "medium" intensity, which is the user's setting working as intended
   * and not a failure — so it must not be logged as one, nor abort the writes after it.
   */
  private async tryLearn(request: LearnPatternRequest): Promise<void> {
    try {
      await learningService.learnPattern(request);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes('not analyzed at current intensity')) {
        log.debug('Pattern skipped at current ML intensity', {
          pattern_type: request.pattern_type,
        });
        return;
      }
      log.error('Failed to learn pattern', { pattern_type: request.pattern_type, error });
    }
  }

  /**
   * Collect command pattern (from terminal)
   */
  async collectCommandPattern(command: string, success: boolean, context?: string): Promise<void> {
    if (!this.shouldCollect()) {
      await this.updateMLEnabledState();
      if (!this.shouldCollect()) return;
    }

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
    if (!this.shouldCollect()) {
      await this.updateMLEnabledState();
      if (!this.shouldCollect()) return;
    }

    const { framework, packageManager, buildCommand, startCommand, devPort } = setup;

    try {
      await this.tryLearn({
        pattern_type: 'framework',
        pattern_data: {
          framework,
          package_manager: packageManager,
        },
        context,
      });

      // The config pattern is what the next project's form reads back to prefill its
      // commands and port, so only record it when there is something to prefill.
      if (buildCommand || startCommand || devPort) {
        await this.tryLearn({
          pattern_type: 'config',
          pattern_data: {
            package_manager: packageManager,
            build_command: buildCommand ?? null,
            start_command: startCommand ?? null,
            dev_port: devPort ?? null,
          },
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

      log.debug('Project setup pattern collected', { ...setup, context });
    } catch (error) {
      log.error('Failed to collect project setup pattern', error);
    }
  }

  /**
   * Collect SDK preference
   */
  async collectSDKPreference(sdkType: string, version: string, context?: string): Promise<void> {
    if (!this.shouldCollect()) {
      await this.updateMLEnabledState();
      if (!this.shouldCollect()) return;
    }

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
    if (!this.shouldCollect()) {
      await this.updateMLEnabledState();
      if (!this.shouldCollect()) return;
    }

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
    if (!this.shouldCollect()) {
      await this.updateMLEnabledState();
      if (!this.shouldCollect()) return;
    }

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
