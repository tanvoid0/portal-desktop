import { AI_CODER_PATH } from '$lib/config/ai-tabs';

/** One link on the Overview page to an area that also has a sidebar entry. */
export interface OverviewArea {
  title: string;
  description: string;
  href: string;
  /** A `NavIcon` name. */
  icon: string;
}

/**
 * The areas the Overview points a new user at. Each `href` is, or sits under, an item in
 * `$lib/config/main-nav.ts` (overviewAreas.test.ts checks), and the copy follows that item's
 * description so the sidebar and this page say the same thing.
 */
export const OVERVIEW_AREAS: OverviewArea[] = [
  {
    title: 'AI Code',
    description: 'A coding agent that works inside one of your projects.',
    href: AI_CODER_PATH,
    icon: 'sparkles',
  },
  {
    title: 'Terminal',
    description: 'A terminal with command blocks and AI help.',
    href: '/terminal',
    icon: 'terminal',
  },
  {
    title: 'Database',
    description: 'Browse SQLite, Postgres, MySQL, MongoDB and Redis databases.',
    href: '/database',
    icon: 'database',
  },
  {
    title: 'Automation',
    description: 'Quick-run actions, blocks and scripts.',
    href: '/automation',
    icon: 'workflow',
  },
  {
    title: 'Devices',
    description: 'Pair phones so they can connect to Portal on this computer.',
    href: '/devices',
    icon: 'mobile-screen-button',
  },
  {
    title: 'Documents',
    description: 'Workspace documentation, notes and a knowledge base.',
    href: '/documents',
    icon: 'file-text',
  },
  {
    title: 'Cloud',
    description: 'Kubernetes clusters.',
    href: '/cloud',
    icon: 'cloud',
  },
  {
    title: 'SDK Manager',
    description: 'Language versions and the local services running on this machine.',
    href: '/sdk',
    icon: 'code',
  },
];

/** The page the "Running services" number is managed on. */
export const RUNNING_SERVICES_PATH = '/sdk/services';
