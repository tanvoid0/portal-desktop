import { confirmAction } from '$lib/utils/confirm';

export const DELETE_PROJECT_TITLE = 'Delete project';
export const DELETE_PROJECT_CONFIRM_LABEL = 'Delete from Portal';

/**
 * Scope of a project delete. The backend only drops Portal's own rows
 * (`ProjectService::delete_project` -> `ProjectRepository::delete`); it never touches
 * the folder, so the copy says so. The path is left out on purpose: the shared
 * confirm dialog cannot wrap a long unbroken path.
 */
export function deleteProjectMessage(name: string): string {
  return `This removes "${name}" from Portal only. Your files are not deleted: the project folder stays on disk, and you can add the project again later.`;
}

/** The one confirm both the Projects list and the project page use. */
export function confirmDeleteProject(project: { name: string }): Promise<boolean> {
  return confirmAction(deleteProjectMessage(project.name), DELETE_PROJECT_TITLE, {
    confirmLabel: DELETE_PROJECT_CONFIRM_LABEL,
    destructive: true,
  });
}
