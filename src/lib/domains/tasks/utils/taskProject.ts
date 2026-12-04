/**
 * A task has one link slot (`resourceType` + `resourceId`) that holds either a
 * project or a document. The edit forms manage both, so they share this to work
 * out what to send. `resourceId`/`resourceType` alone can only set a link; the
 * backend removes one only when told `clearResource`.
 */
import { ResourceType } from '$lib/domains/shared/types/resourceType';
import type { Task, UpdateTaskRequest } from '../types';

type Linked = Pick<Task, 'resourceType' | 'resourceId'>;

export type TaskLinkPatch = Pick<
  UpdateTaskRequest,
  'resourceType' | 'resourceId' | 'clearResource'
>;

function idOf(task: Linked | null | undefined, type: ResourceType): string {
  return task?.resourceType === type && task.resourceId ? task.resourceId : '';
}

/** Id of the project the task is linked to, or '' when it has none. */
export function linkedProjectId(task: Linked | null | undefined): string {
  return idOf(task, ResourceType.PROJECT);
}

/** Id of the document the task is linked to, or '' when it has none. */
export function linkedDocumentId(task: Linked | null | undefined): string {
  return idOf(task, ResourceType.DOCUMENT);
}

/**
 * The link fields to save for a form that now shows `projectId` / `documentId`
 * ('' = none). A project wins when both are set, because the slot holds one.
 * Empty when the link is unchanged, and for tasks linked to something the forms
 * do not manage (a GitHub issue), which must not be wiped by an unrelated edit.
 */
export function taskLinkPatch(
  task: Linked | null | undefined,
  choice: { projectId: string; documentId: string }
): TaskLinkPatch {
  const next = choice.projectId
    ? { type: ResourceType.PROJECT, id: choice.projectId }
    : choice.documentId
      ? { type: ResourceType.DOCUMENT, id: choice.documentId }
      : null;
  const hadProject = linkedProjectId(task);
  const hadDocument = linkedDocumentId(task);

  if (next) {
    const unchanged =
      next.type === ResourceType.PROJECT ? hadProject === next.id : hadDocument === next.id;
    return unchanged ? {} : { resourceType: next.type, resourceId: next.id };
  }
  return hadProject || hadDocument ? { clearResource: true } : {};
}
