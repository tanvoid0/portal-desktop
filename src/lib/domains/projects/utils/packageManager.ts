/**
 * The package manager a project's Actions run with: the user's pin when there is
 * one, else whatever detection found. The pin lives in its own column
 * (`package_manager_override`) so a re-detect can never overwrite it. It applies
 * to JS-family projects only: on a cargo or pip project it would swap their default
 * actions for npm ones.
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

/** Whether `value` is one of the managers a pin can switch between. */
export function isJsPackageManager(value: unknown): boolean {
  return normalizePackageManagerOverride(value) !== null;
}

/**
 * The override when it is valid and the project is JS-family, otherwise the detected
 * manager. Nothing detected counts as npm, which is what every caller falls back to.
 */
export function effectivePackageManager<D extends string | undefined>(
  override: string | null | undefined,
  detected: D
): string | D {
  if (detected && !isJsPackageManager(detected)) return detected;
  return normalizePackageManagerOverride(override) ?? detected;
}

/** The "Runs with" picker: for a JS-family project, or when there is a pin to clear. */
export function showPackageManagerPicker(
  detected: string | undefined,
  pinned: string | null | undefined
): boolean {
  return isJsPackageManager(detected) || normalizePackageManagerOverride(pinned) !== null;
}
