/**
 * Quick Run's "Package manager" for a registered project: the one its Actions run with
 * (pin, else detected), waiting for the registry that names it. Always one of the four the
 * select offers, so a pick never leaves the previous project's manager behind.
 */

import { resolvePackageManagerName } from '$lib/domains/actions/profile';
import type { Project } from '$lib/domains/projects/types';
import { projectIconRegistry } from '$lib/domains/projects/utils/iconRegistry';
import {
  normalizePackageManagerOverride,
  type PackageManagerChoice,
} from '$lib/domains/projects/utils/packageManager';

export async function quickRunPackageManager(project: Project): Promise<PackageManagerChoice> {
  await projectIconRegistry.ensureNames(project);
  // A cargo or pip project has no entry in the select: npm, the page's default.
  return normalizePackageManagerOverride(resolvePackageManagerName(project)) ?? 'npm';
}
