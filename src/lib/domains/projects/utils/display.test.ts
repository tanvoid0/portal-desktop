import { describe, expect, it } from 'vitest';
import { describeProjectActivity, readableDescription } from './display';

describe('readableDescription', () => {
  it('drops HTML, badge links and a tag cut off mid-way', () => {
    expect(
      readableDescription(
        '<p align="center"> <img src="./header.png" width="1000"> </p> Ollama GUI A web interface <img src="x'
      )
    ).toBe('Ollama GUI A web interface');
    expect(
      readableDescription('CICD https://github.com/a/b/badge.svg?branch=main Spring Boot app')
    ).toBe('CICD Spring Boot app');
  });

  it('leaves plain text and empty input alone', () => {
    expect(readableDescription('Marketing site for Aipairs')).toBe('Marketing site for Aipairs');
    expect(readableDescription(undefined)).toBe('');
  });
});

describe('describeProjectActivity', () => {
  it('says no activity yet, not a bare "never" or the "stale" fallback', () => {
    const label = describeProjectActivity({ activity_status: undefined });
    expect(label.when).toBe('No activity yet');
    expect(label.title).not.toMatch(/stale|never/i);
    expect(describeProjectActivity({ activity_status: 'stale' }).when).toBe('No activity yet');
  });

  it('names the status and when, preferring the scan over the last open', () => {
    const label = describeProjectActivity({
      activity_status: 'active',
      last_activity: new Date(Date.now() - 3 * 60 * 60 * 1000),
      last_opened: new Date(0),
    });
    expect(label.when).toBe('3h ago');
    expect(label.title).toBe('active · last activity 3h ago');
  });

  it('falls back to the last time it was opened', () => {
    const label = describeProjectActivity({ last_opened: new Date(Date.now() - 5 * 60 * 1000) });
    expect(label.when).toBe('5m ago');
    expect(label.title).toBe('stale · last activity 5m ago');
  });
});
