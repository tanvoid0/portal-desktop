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
    description: 'Remembers Terminal commands and workflows (commands you run in a row)',
  },
  {
    value: 'medium' as MLIntensity,
    label: 'Medium',
    description: 'Also remembers project setups and what you add in Settings',
  },
  {
    value: 'deep' as MLIntensity,
    label: 'Deep',
    description: 'Everything Medium does, plus code patterns (habits in your code)',
  },
];

const KEEPS_USING = 'What Portal already learned keeps being used.';
// Both kinds are allowed at their level, but nothing in the app records them yet.
const WORKFLOWS = 'A workflow is a series of Terminal commands you run in a row.';
const CODE_PATTERNS = 'A code pattern is a habit Portal would spot in the code you write.';
const NO_SETUPS =
  'New project setups and the frameworks, languages and package managers you add are not remembered, so New Project learns nothing new from them.';

export const intensityDescriptions: Record<MLIntensity, string> = {
  fast: `Only Terminal commands are recorded. ${NO_SETUPS} ${KEEPS_USING}`,
  light: `Terminal commands and workflows are recorded. ${WORKFLOWS} Nothing records workflows yet, so Light behaves like Fast today. ${NO_SETUPS} ${KEEPS_USING}`,
  medium: `Project setups, Terminal commands and what you add in Settings are recorded, so New Project can pre-fill from your past projects. ${KEEPS_USING}`,
  deep: `Records everything Medium does, plus code patterns. ${CODE_PATTERNS} Nothing records code patterns yet, so Deep behaves like Medium today. ${KEEPS_USING}`,
};
