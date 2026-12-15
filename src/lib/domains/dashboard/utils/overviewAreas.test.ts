import { describe, expect, it } from 'vitest';
import { buildMainNavSections } from '$lib/config/main-nav';
import { OVERVIEW_AREAS, RUNNING_SERVICES_PATH } from './overviewAreas';

const navUrls = buildMainNavSections(null).flatMap((section) =>
  section.items.flatMap((item) => [item.url, ...(item.submenu ?? []).map((sub) => sub.url)])
);

const underNav = (href: string) =>
  navUrls.some((url) => href === url || (url !== '/' && href.startsWith(`${url}/`)));

describe('OVERVIEW_AREAS', () => {
  it('only links to areas the sidebar also has', () => {
    for (const area of OVERVIEW_AREAS) {
      expect(underNav(area.href), `${area.title} -> ${area.href}`).toBe(true);
    }
  });

  it('names the areas a new user would not find otherwise', () => {
    const titles = OVERVIEW_AREAS.map((a) => a.title);
    for (const title of ['AI Code', 'Database', 'Devices', 'Automation', 'Documents']) {
      expect(titles).toContain(title);
    }
  });

  it('links Running services to a page under a sidebar entry', () => {
    expect(underNav(RUNNING_SERVICES_PATH)).toBe(true);
  });
});
