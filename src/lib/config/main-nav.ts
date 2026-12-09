import type { NavSection } from '$lib/components/shell/nav-types';
import {
  openTaskCount,
  taskBadgeTitle,
  type TaskCountStats,
} from '$lib/domains/dashboard/utils/taskCounts';

export interface DashboardNavOverview {
  running_services_count?: number;
  project_stats?: { total_projects?: number };
  task_stats?: TaskCountStats;
}

export function buildMainNavSections(
  overview: DashboardNavOverview | null | undefined
): NavSection[] {
  const projectCount = overview?.project_stats?.total_projects ?? 0;
  // Open tasks, the number the Tasks page opens on; archived ones are named in the tooltip.
  const taskCount = openTaskCount(overview?.task_stats);
  const runningServices = overview?.running_services_count ?? 0;

  return [
    {
      title: 'Navigation',
      items: [
        {
          title: 'Overview',
          url: '/',
          icon: 'home',
          description: 'Portal Desktop home',
          badge: null,
        },
        {
          title: 'SDK Manager',
          url: '/sdk',
          icon: 'code',
          description: 'SDK version management',
          badge: runningServices > 0 ? runningServices : null,
          submenu: [
            {
              title: 'Node.js',
              url: '/sdk/nodejs',
              icon: 'devicon-nodejs-plain',
              description: 'Node.js SDK management',
            },
            {
              title: 'Python',
              url: '/sdk/python',
              icon: 'devicon-python-plain',
              description: 'Python SDK management',
            },
            {
              title: 'Java',
              url: '/sdk/java',
              icon: 'devicon-java-plain',
              description: 'Java SDK management',
            },
            {
              title: 'Rust',
              url: '/sdk/rust',
              icon: 'devicon-rust-plain',
              description: 'Rust SDK management',
            },
            {
              title: 'Go',
              url: '/sdk/go',
              icon: 'devicon-go-plain',
              description: 'Go SDK management',
            },
          ],
        },
      ],
    },
    {
      title: 'Work',
      items: [
        {
          title: 'Terminal',
          url: '/terminal',
          icon: 'terminal',
          description: 'Interactive terminal workspace with command blocks and AI',
          badge: null,
        },
        {
          title: 'Projects',
          url: '/projects',
          icon: 'folder',
          description: 'Project management',
          badge: projectCount > 0 ? projectCount : null,
          submenu: [
            {
              title: 'Sync',
              url: '/projects/sync',
              icon: 'rotate',
              description: 'Pull, push and back up every project',
            },
            {
              title: 'Audit',
              url: '/projects/audit',
              icon: 'scan-search',
              description: 'Discover and triage projects across your drives',
            },
          ],
        },
        {
          title: 'Tasks',
          url: '/tasks',
          icon: 'check-square',
          description: 'Task management',
          badge: taskCount > 0 ? taskCount : null,
          badgeTitle: taskBadgeTitle(overview?.task_stats),
        },
        {
          title: 'GitHub',
          url: '/github',
          icon: 'github',
          description: 'GitHub repositories and issues',
          badge: null,
          submenu: [
            {
              title: 'Repositories',
              url: '/github/repos',
              icon: 'folder',
              description: 'Browse and clone repositories',
            },
            {
              title: 'Issues',
              url: '/github/issues',
              icon: 'message-square',
              description: 'View and manage issues',
            },
          ],
        },
        {
          title: 'Action Runs',
          url: '/pipeline-runs',
          icon: 'history',
          description: 'Global history of action and pipeline executions',
          badge: null,
        },
      ],
    },
    {
      title: 'Build',
      items: [
        {
          title: 'AI',
          url: '/ai',
          icon: 'sparkles',
          description: 'AI chat and coding agent',
          badge: null,
        },
        {
          title: 'Automation',
          url: '/automation',
          icon: 'workflow',
          description: 'Quick-run actions, blocks, scripts, and utilities',
          badge: null,
        },
        {
          title: 'Utilities',
          url: '/utilities',
          icon: 'wrench',
          description: 'Disk cleanup, environment variables, and system tools',
          badge: null,
          submenu: [
            {
              title: 'Disk Utility',
              url: '/utilities/disk',
              icon: 'hard-drive',
              description: 'AI-assisted disk cleanup with human review',
            },
            {
              title: 'Environment Variables',
              url: '/utilities/environment',
              icon: 'variable',
              description: 'Edit user and system environment variables',
            },
            {
              title: 'Uninstaller',
              url: '/utilities/uninstaller',
              icon: 'trash',
              description: 'Uninstall programs and clean up what they leave behind',
            },
          ],
        },
      ],
    },
    {
      title: 'Infra',
      items: [
        {
          title: 'Cloud (Kubernetes)',
          url: '/cloud',
          icon: 'cloud',
          description: 'Kubernetes cluster management',
          badge: null,
        },
        {
          title: 'Local Docker',
          url: '/deployments',
          icon: 'container',
          description: 'Local Docker container management',
          badge: null,
        },
        {
          title: 'System',
          url: '/system',
          icon: 'gauge',
          description: 'Live CPU, memory and disk usage',
          badge: null,
        },
        {
          title: 'Logs',
          url: '/logs',
          icon: 'scroll',
          description: 'Live app logs: backend, frontend errors and crashes',
          badge: null,
        },
        {
          title: 'Database',
          url: '/database',
          icon: 'database',
          description: 'Browse SQLite, Postgres, MySQL, MongoDB, and Redis databases',
          badge: null,
        },
        {
          title: 'Devices',
          url: '/devices',
          icon: 'mobile-screen-button',
          description: 'Pair and manage phones connecting to Portal Desktop',
          badge: null,
        },
        {
          title: 'Credentials',
          url: '/credentials',
          icon: 'lock',
          description: 'Secure credential vault',
          badge: null,
        },
      ],
    },
    {
      title: 'Docs & Settings',
      items: [
        {
          title: 'Documents',
          url: '/documents',
          icon: 'file-text',
          description: 'Workspace documentation',
          badge: null,
        },
        {
          title: 'Settings',
          url: '/settings',
          icon: 'settings',
          description: 'Application settings',
          badge: null,
        },
      ],
    },
  ];
}
