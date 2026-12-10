import { describe, expect, it } from 'vitest';
import {
  composeReviewMessage,
  MAX_EXCERPT_LINES,
  reviewKey,
  type ReviewComment,
} from './reviewComment';

const one: ReviewComment = {
  id: 'r1',
  path: 'src/a.ts',
  where: 'lines 11-12',
  excerpt: ['-old', '+new'],
  text: ' Why not keep the old name? ',
};

describe('composeReviewMessage', () => {
  it('is the typed text when there is nothing to review', () => {
    expect(composeReviewMessage([], 'hello')).toBe('hello');
  });

  it('puts the comment, its lines and then the typed text in one message', () => {
    expect(composeReviewMessage([one], 'Please fix.')).toBe(
      [
        'A review comment on your changes:',
        '1. src/a.ts, lines 11-12\n```diff\n-old\n+new\n```\nWhy not keep the old name?',
        'Please fix.',
      ].join('\n\n')
    );
  });

  it('sends the comments alone when nothing was typed, numbered', () => {
    const two = { ...one, id: 'r2', path: 'b.rs', where: '', excerpt: ['+x'], text: 'No.' };
    const out = composeReviewMessage([one, two], '  ');
    expect(out.startsWith('2 review comments on your changes:')).toBe(true);
    expect(out).toContain('\n\n2. b.rs\n```diff\n+x\n```\nNo.');
    expect(out.endsWith('No.')).toBe(true);
  });

  it('fences with more backticks than the code holds', () => {
    const c = { ...one, excerpt: ['+const s = ```x```;'] };
    expect(composeReviewMessage([c], '')).toContain('````diff\n+const s = ```x```;\n````\n');
  });

  it('keeps the first lines of a long excerpt and counts the rest', () => {
    const lines = Array.from({ length: MAX_EXCERPT_LINES + 3 }, (_, i) => `+l${i}`);
    const out = composeReviewMessage([{ ...one, excerpt: lines }], '');
    expect(out).toContain(`+l${MAX_EXCERPT_LINES - 1}\n… 3 more lines\n`);
    expect(out).not.toContain(`+l${MAX_EXCERPT_LINES}\n`);
  });
});

describe('reviewKey', () => {
  it('is the same for the same folder however it is spelled', () => {
    expect(reviewKey('D:\\projects\\App\\')).toBe(reviewKey('d:/projects/app'));
    expect(reviewKey('/home/a')).not.toBe(reviewKey('/home/b'));
  });
});
