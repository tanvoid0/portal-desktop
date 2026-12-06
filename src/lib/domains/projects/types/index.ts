/**
 * Projects domain types
 */

import type { BaseEntity } from '$lib/domains/shared/types';

export interface Project extends BaseEntity {
  name: string;
  description?: string;
  path: string;
  status: ProjectStatus;
  /** Manual grouping: project this one is nested under. null/undefined = ungrouped. */
  parent_id?: number | null;
  framework_ids?: number[]; // Many-to-many: array of framework IDs
  package_manager_ids?: number[]; // Many-to-many: array of package manager IDs
  language_ids?: number[]; // Many-to-many: array of language IDs
  build_command?: string;
  start_command?: string;
  test_command?: string;
  output_directory?: string;
  dev_port?: number;
  prod_port?: number;
  starred: boolean;
  open_count: number;
  last_opened?: Date;
  size: number;
  file_count: number;
  git_repository?: string;
  git_branch?: string;
  git_commit?: string;
  has_uncommitted_changes: boolean;
  last_commit?: Date;
  /** `<root>/<area…>/<folder>` from discovery, e.g. `production/flutter/aipairs`. */
  discovery_path?: string;
  /** `active` | `recent` | `dormant` | `stale`, from the last discovery scan. */
  activity_status?: string;
  /** Newest file or commit time seen by discovery. */
  last_activity?: Date;
  /** `none` | `low` | `med` | `high`, from the last discovery scan. */
  risk_level?: string;
  unpushed_commits?: number;
  has_remote?: boolean;
  /** Manually set SDLC stage. null/undefined = not set. */
  stage?: ProjectStage | null;
  /**
   * Manual "don't consider for next work" flag. Independent of `status`,
   * which the disk-scan import also writes for an unrelated reason
   * (missing on disk, not "I archived this").
   */
  archived: boolean;
  /** Cleared for Sync all's push step. */
  push_ok: boolean;
  /** Package manager Actions run with (npm | pnpm | yarn | bun); null = auto-detected. */
  package_manager_override?: string | null;
  created_at?: Date;
  updated_at?: Date;
  metadata: ProjectMetadata;
}

export enum ProjectStatus {
  ACTIVE = 'active',
  ARCHIVED = 'archived',
  DELETED = 'deleted',
}

export type ProjectStage = 'idea' | 'in_progress' | 'stable' | 'released';

export const PROJECT_STAGES: { value: ProjectStage; label: string }[] = [
  { value: 'idea', label: 'Idea' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'stable', label: 'Stable' },
  { value: 'released', label: 'Released' },
];

export interface ProjectSettings {
  buildCommand?: string;
  startCommand?: string;
  testCommand?: string;
  outputDirectory?: string;
  environment?: Record<string, string>;
  ports?: {
    dev?: number;
    prod?: number;
  };
  framework?: string;
  packageManager?: 'npm' | 'yarn' | 'pnpm';
}

export interface ProjectMetadata {
  lastOpened?: Date;
  openCount: number;
  size: number;
  fileCount: number;
  gitInfo?: GitInfo;
  dependencies?: DependencyInfo;
  framework?: string;
}

export interface GitInfo {
  repository?: string;
  branch?: string;
  commit?: string;
  hasUncommittedChanges: boolean;
  lastCommit?: Date;
}

export interface DependencyInfo {
  packageManager: string;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  outdated: string[];
  vulnerabilities: string[];
}

export interface CreateProjectRequest {
  name: string;
  description?: string;
  path: string;
  framework_ids?: number[]; // Many-to-many: array of framework IDs
  package_manager_ids?: number[]; // Many-to-many: array of package manager IDs
  language_ids?: number[]; // Many-to-many: array of language IDs
  build_command?: string;
  start_command?: string;
  test_command?: string;
  output_directory?: string;
  dev_port?: number;
  prod_port?: number;
  settings?: ProjectSettings;
}

export interface UpdateProjectRequest {
  name?: string;
  description?: string;
  path?: string;
  status?: ProjectStatus;
  framework_ids?: number[]; // Many-to-many: array of framework IDs
  package_manager_ids?: number[]; // Many-to-many: array of package manager IDs
  language_ids?: number[]; // Many-to-many: array of language IDs
  build_command?: string;
  start_command?: string;
  test_command?: string;
  output_directory?: string;
  dev_port?: number;
  prod_port?: number;
}

export interface ProjectTemplate {
  id: string;
  name: string;
  description: string;
  framework?: string;
  repository?: string;
  commands: {
    create: string;
    install?: string;
    start?: string;
  };
}

export interface ProjectStats {
  total_projects: number;
  active_projects: number;
  archived_projects: number;
  total_size: number;
  most_used_type: string;
  recent_projects: Project[];
}

/** An app, service or package found inside a project's folders. */
export interface ProjectModule {
  id: number;
  project_id: number;
  /** Relative to the project root, forward slashes. */
  rel_path: string;
  name: string;
  /** flutter, nestjs, android, ... see utils/moduleStacks.ts. */
  stack: string;
  role: 'app' | 'service' | 'package';
}
