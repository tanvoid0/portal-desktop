import type { ForgetSummary } from '../types';

export const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function normalizeForgetSummary(raw: unknown): ForgetSummary {
  const r = (raw ?? {}) as Record<string, unknown>;
  return {
    patterns: count(r.patterns_deleted),
    events: count(r.events_deleted),
    preferences: count(r.preferences_deleted),
  };
}
