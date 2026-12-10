import { reviewKey, type ReviewComment } from '../utils/reviewComment.js';

/**
 * Review comments written on a diff and not sent yet. The diff panel adds them and the composer
 * shows them as chips and sends them with the next message, so they live here, keyed by the
 * workspace folder both of them know, not in either component.
 */
class ReviewComments {
  private byRoot = $state<Record<string, ReviewComment[]>>({});
  private seq = 0;

  for(workspaceRoot: string): ReviewComment[] {
    return this.byRoot[reviewKey(workspaceRoot)] ?? [];
  }

  add(workspaceRoot: string, comment: Omit<ReviewComment, 'id'>): void {
    const key = reviewKey(workspaceRoot);
    const id = `review-${++this.seq}`;
    this.byRoot[key] = [...(this.byRoot[key] ?? []), { ...comment, id }];
  }

  remove(workspaceRoot: string, id: string): void {
    const key = reviewKey(workspaceRoot);
    this.byRoot[key] = (this.byRoot[key] ?? []).filter((c) => c.id !== id);
  }

  clear(workspaceRoot: string): void {
    this.byRoot[reviewKey(workspaceRoot)] = [];
  }
}

export const reviewComments = new ReviewComments();
