/**
 * The package manager a project's Actions run with: the user's pin when there is
 * one, else whatever detection found. The pin lives in its own column
 * (`package_manager_override`) so a re-detect can never overwrite it.
 */

export const PACKAGE_MANAGER_CHOICES = ['npm', 'pnpm', 'yarn', 'bun'] as const;

export type PackageManagerChoice = (typeof PACKAGE_MANAGER_CHOICES)[number];

/** The pinned manager if `value` is one of the four we run, else null (= auto). */
export function normalizePackageManagerOverride(value: unknown): PackageManagerChoice | null {
  if (typeof value !== 'string') return null;
  const pm = value.trim().toLowerCase();
  return (PACKAGE_MANAGER_CHOICES as readonly string[]).includes(pm)
    ? (pm as PackageManagerChoice)
    : null;
}

/** The override when valid, otherwise the detected manager. */
export function effectivePackageManager<D extends string | undefined>(
  override: string | null | undefined,
  detected: D
): string | D {
  return normalizePackageManagerOverride(override) ?? detected;
}
