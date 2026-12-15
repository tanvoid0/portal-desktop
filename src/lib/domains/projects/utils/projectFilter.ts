/**
 * The Projects list filter, and the wording of its empty state. Kept out of the page
 * so the rows shown and the hint about hidden archived projects use one predicate.
 */

import type { Project } from '$lib/domains/projects/types';

export interface ProjectFilters {
  search: string;
  stack: string | null;
  activity: string | null;
  stage: string | null;
  starredOnly: boolean;
  showArchived: boolean;
}

export function matchesProjectFilters(
  project: Project,
  filters: ProjectFilters,
  stackNames: (project: Project) => string[]
): boolean {
  const query = filters.search.trim().toLowerCase();
  if (query) {
    if (
      !project.name.toLowerCase().includes(query) &&
      !project.description?.toLowerCase().includes(query) &&
      !project.path.toLowerCase().includes(query)
    ) {
      return false;
    }
  }
  if (filters.stack && !stackNames(project).includes(filters.stack)) return false;
  if (filters.activity && project.activity_status !== filters.activity) return false;
  if (filters.stage && (project.stage ?? 'none') !== filters.stage) return false;
  if (filters.starredOnly && !project.starred) return false;
  if (!filters.showArchived && project.archived) return false;
  return true;
}

/**
 * True when "Show archived" is off and at least one archived project would match the
 * other filters, so turning it on would reveal something.
 */
export function hasMatchingArchived(
  projects: Project[],
  filters: ProjectFilters,
  stackNames: (project: Project) => string[]
): boolean {
  if (filters.showArchived) return false;
  const withArchived = { ...filters, showArchived: true };
  return projects.some((p) => p.archived && matchesProjectFilters(p, withArchived, stackNames));
}

/**
 * The line under "No projects found" once filters are on. The search text is blamed only when
 * the search alone hides everything; if a project matches it and a chip filter (Starred,
 * stack, stage, activity) removes it, the chips are part of the cause.
 */
export function emptyFilteredHint(
  projects: Project[],
  filters: ProjectFilters,
  stackNames: (project: Project) => string[]
): string {
  if (hasMatchingArchived(projects, filters, stackNames)) {
    return 'All matching projects are archived — turn on "Show archived" to see them';
  }
  const query = filters.search.trim();
  if (!query) return 'Try adjusting your search criteria';
  const searchOnly: ProjectFilters = {
    ...filters,
    stack: null,
    activity: null,
    stage: null,
    starredOnly: false,
  };
  const searchHidesAll = !projects.some((p) => matchesProjectFilters(p, searchOnly, stackNames));
  return searchHidesAll ? `No projects match "${query}".` : 'Try adjusting your search criteria';
}
