// What the user controls about learned data: the sync backup switch and forgetting.
import { invokeClient } from '$lib/utils/invokeClient';
import { count, normalizeForgetSummary } from '../utils/normalizeLearning';
import type { ForgetSummary } from '../types';

/** Whether the Online sync backup includes learned patterns. Off until the user turns it on. */
export async function getSyncLearnedPatterns(): Promise<boolean> {
  return (await invokeClient.post<unknown>('get_sync_learned_patterns')) === true;
}

export async function setSyncLearnedPatterns(enabled: boolean): Promise<void> {
  await invokeClient.post<void>('set_sync_learned_patterns', { enabled });
}

/** Returns how many activity entries holding the item went with it. */
export async function forgetLearnedPattern(patternId: number): Promise<number> {
  return count(await invokeClient.post<unknown>('forget_learned_pattern', { patternId }));
}

export async function forgetAllLearning(): Promise<ForgetSummary> {
  return normalizeForgetSummary(await invokeClient.post<unknown>('forget_all_learning'));
}
