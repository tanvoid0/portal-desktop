import { invoke } from '$lib/backend';
import type { ProjectModule } from '$lib/domains/projects/types';

export const fetchAllModules = () => invoke<ProjectModule[]>('get_all_project_modules');

/** Rescans every project's folders; slow on a big list, so call it in the background. */
export const refreshAllModules = () => invoke<ProjectModule[]>('refresh_all_project_modules');

export const refreshProjectModules = (projectId: number) =>
  invoke<ProjectModule[]>('refresh_project_modules', { projectId });
