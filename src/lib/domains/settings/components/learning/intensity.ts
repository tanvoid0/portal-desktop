import type { MLIntensity } from '$lib/domains/learning';

/**
 * What each level changes: which kinds of things Portal is allowed to *record*
 * (`MLIntensityManager::should_analyze_pattern`). Anything already learned keeps being used
 * at every level. Batch size, processing delay and predictive actions exist in Rust but
 * nothing reads them, so they are deliberately not described here.
 */
export const intensityOptions = [
  {
    value: 'fast' as MLIntensity,
    label: 'Fast',
    description: 'Remembers Terminal commands only',
  },
  {
    value: 'light' as MLIntensity,
    label: 'Light',
    description: 'Remembers Terminal commands and workflows',
  },
  {
    value: 'medium' as MLIntensity,
    label: 'Medium',
    description: 'Also remembers project setups and what you add in Settings',
  },
  {
    value: 'deep' as MLIntensity,
    label: 'Deep',
    description: 'Everything Medium does, plus code patterns',
  },
];

const KEEPS_USING = 'What Portal already learned keeps being used.';
const NO_SETUPS =
  'New project setups and the frameworks, languages and package managers you add are not remembered, so New Project learns nothing new from them.';

export const intensityDescriptions: Record<MLIntensity, string> = {
  fast: `Only Terminal commands are recorded. ${NO_SETUPS} ${KEEPS_USING}`,
  light: `Terminal commands and workflows are recorded. ${NO_SETUPS} ${KEEPS_USING}`,
  medium: `Project setups, Terminal commands and what you add in Settings are recorded, so New Project can pre-fill from your past projects. ${KEEPS_USING}`,
  deep: `Records everything Medium does, plus code patterns. Nothing records code patterns yet, so Deep behaves like Medium today. ${KEEPS_USING}`,
};
