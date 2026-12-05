/**
 * Labels for the task Project picker. A project's name is only a folder name, so two
 * projects can share one; those get a detail in brackets to tell them apart.
 */

export interface ProjectLabelSource {
  id: string | number;
  name: string;
  path?: string | null;
}

export interface ProjectOption {
  value: string;
  label: string;
}

/**
 * One option per project, sorted by label. A name used once stays bare. A shared name
 * gets its folder; a project without a folder says so and shows its id, and so does one
 * whose folder is shared too, so every label is unique and none ends in empty brackets.
 */
export function projectOptions(projects: readonly ProjectLabelSource[]): ProjectOption[] {
  const nameCount = new Map<string, number>();
  for (const p of projects) nameCount.set(p.name, (nameCount.get(p.name) ?? 0) + 1);

  const draft = projects.map((p) => {
    const shared = (nameCount.get(p.name) ?? 0) > 1;
    const folder = p.path?.trim() ?? '';
    const label = !shared
      ? p.name
      : folder
        ? `${p.name} (${folder})`
        : `${p.name} (no folder, #${p.id})`;
    return { p, shared, folder, label };
  });

  const labelCount = new Map<string, number>();
  for (const { label } of draft) labelCount.set(label, (labelCount.get(label) ?? 0) + 1);

  return draft
    .map(({ p, shared, folder, label }) => ({
      value: String(p.id),
      // Same name and same folder: only the id is left to tell them apart.
      label:
        shared && folder && (labelCount.get(label) ?? 0) > 1
          ? `${p.name} (${folder}, #${p.id})`
          : label,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
