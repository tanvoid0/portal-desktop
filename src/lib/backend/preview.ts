/**
 * The "Look around without data" fallback, kept exactly as `invokeClient` had
 * it so this step changes nothing a user can see.
 *
 * **ADR-0001 step 5 deletes this file.** The decision is already made there:
 * "No made-up results. `getEmptyValue` and the `strategy` option go. With no
 * backend there is one waiting screen (`dev-app-gate.svelte`), and 'Look around
 * without data' becomes an explicit preview transport that throws
 * `backend_down` for every call." Nothing new should start depending on it.
 *
 * It only ever runs with `browserShim.ts`'s no-backend stub installed — never in
 * the desktop window, never on a paired device.
 */

/**
 * An empty value shaped by the command's name, because TypeScript's types are
 * gone at runtime. Arrays answer `[]` (never `null`, which a `.map` would die
 * on), counts `0`, paths and URLs `''`, everything else `null`.
 *
 * Moved verbatim from `invokeClient.getEmptyValue`; the patterns are what they
 * were. See the file comment: step 5 removes the lot.
 */
export function emptyValueFor<T>(command: string): T {
  const arrayPatterns = [
    /^get_all_/,
    /^get_.*_list$/,
    /^list_/,
    /^search_/,
    /^get_tasks$/,
    /^get_projects$/,
    /^get_subtasks$/,
    /^get_main_tasks$/,
    /^get_overdue_tasks$/,
    /^get_due_today_tasks$/,
    /^get_unestimated_tasks$/,
    /^get_all_ides$/,
    /^get_all_frameworks$/,
    /^get_all_package_managers$/,
    /^get_all_languages$/,
    /^get_suggested_/,
    /^detect_installed_/,
    /^get_all_framework_ide_mappings$/,
    /^k8s_load_clusters$/,
    /^k8s_list_/,
  ];
  if (arrayPatterns.some((pattern) => pattern.test(command))) {
    return [] as T;
  }

  const numberPatterns = [/^get_.*_count$/, /^count_/];
  if (numberPatterns.some((pattern) => pattern.test(command))) {
    return 0 as T;
  }

  const stringPatterns = [/^get_.*_path$/, /^get_.*_url$/];
  if (stringPatterns.some((pattern) => pattern.test(command))) {
    return '' as T;
  }

  return null as T;
}
