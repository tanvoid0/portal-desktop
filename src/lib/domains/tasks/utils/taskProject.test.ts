import { describe, it, expect } from 'vitest';
import { linkedDocumentId, linkedProjectId, taskLinkPatch } from './taskProject';

const inProject = { resourceType: 'project', resourceId: '3' };
const withDocument = { resourceType: 'document', resourceId: '9' };
const withIssue = { resourceType: 'github_issue', resourceId: '12' };
const none = {};

describe('linkedProjectId / linkedDocumentId', () => {
  it('reads only the matching kind', () => {
    expect(linkedProjectId(inProject)).toBe('3');
    expect(linkedProjectId(withDocument)).toBe('');
    expect(linkedDocumentId(withDocument)).toBe('9');
    expect(linkedDocumentId(inProject)).toBe('');
  });

  it('is empty for a missing task or a half-written link', () => {
    expect(linkedProjectId(undefined)).toBe('');
    expect(linkedProjectId({ resourceType: 'project' })).toBe('');
  });
});

describe('taskLinkPatch', () => {
  it('links a new task to the chosen project', () => {
    expect(taskLinkPatch(undefined, { projectId: '3', documentId: '' })).toEqual({
      resourceType: 'project',
      resourceId: '3',
    });
  });

  it('sends nothing for a new task with no link', () => {
    expect(taskLinkPatch(undefined, { projectId: '', documentId: '' })).toEqual({});
  });

  it('moves a task to another project', () => {
    expect(taskLinkPatch(inProject, { projectId: '4', documentId: '' })).toEqual({
      resourceType: 'project',
      resourceId: '4',
    });
  });

  it('sends nothing when the project is unchanged', () => {
    expect(taskLinkPatch(inProject, { projectId: '3', documentId: '' })).toEqual({});
  });

  it('clears the link when the project is removed', () => {
    expect(taskLinkPatch(inProject, { projectId: '', documentId: '' })).toEqual({
      clearResource: true,
    });
  });

  it('clears a document link that the form dropped (it used to stay put)', () => {
    expect(taskLinkPatch(withDocument, { projectId: '', documentId: '' })).toEqual({
      clearResource: true,
    });
  });

  it('keeps a document link the form still shows', () => {
    expect(taskLinkPatch(withDocument, { projectId: '', documentId: '9' })).toEqual({});
  });

  it('lets a project replace a document, since the slot holds one', () => {
    expect(taskLinkPatch(withDocument, { projectId: '3', documentId: '9' })).toEqual({
      resourceType: 'project',
      resourceId: '3',
    });
  });

  it('lets a document replace a project', () => {
    expect(taskLinkPatch(inProject, { projectId: '', documentId: '9' })).toEqual({
      resourceType: 'document',
      resourceId: '9',
    });
  });

  it('does not wipe a link the forms do not manage', () => {
    expect(taskLinkPatch(withIssue, { projectId: '', documentId: '' })).toEqual({});
    expect(taskLinkPatch(none, { projectId: '', documentId: '' })).toEqual({});
  });
});
