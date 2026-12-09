export interface NavItem {
  title: string;
  url: string;
  icon?: string;
  description?: string;
  badge?: string | number | null;
  /** Tooltip for the badge, for when the bare number needs its meaning spelled out. */
  badgeTitle?: string;
  submenu?: NavItem[];
}

export interface NavSection {
  title: string;
  items: NavItem[];
}
