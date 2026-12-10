import { isFeedVerbosity, type FeedVerbosity } from '../utils/feedBlocks.js';

const KEY = 'portal-coder-feed-verbosity';

function saved(): FeedVerbosity {
  if (typeof localStorage === 'undefined') return 'all';
  try {
    const value = localStorage.getItem(KEY);
    return isFeedVerbosity(value) ? value : 'all';
  } catch {
    return 'all';
  }
}

/** How much of a run every coder feed shows. One setting for all threads and providers. */
class FeedVerbosityState {
  value = $state<FeedVerbosity>(saved());

  set(value: FeedVerbosity): void {
    this.value = value;
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(KEY, value);
    } catch {
      // not saved: it still applies until the page reloads
    }
  }
}

export const feedVerbosity = new FeedVerbosityState();
