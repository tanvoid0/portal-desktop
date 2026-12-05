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
 * One option per project, sorted by label. A name used once stays bare (`#<id>` when the
 * name is empty, so a row is never blank). A shared name gets its folder; a project
 * without a folder says so and shows its id, and so does one whose folder is shared
 * too, so every label is unique and none ends in empty brackets.
 */
export function projectOptions(projects: readonly ProjectLabelSource[]): ProjectOption[] {
  const named = projects.map((p) => ({ p, name: p.name.trim() || `#${p.id}` }));

  const nameCount = new Map<string, number>();
  for (const { name } of named) nameCount.set(name, (nameCount.get(name) ?? 0) + 1);

  const draft = named.map(({ p, name }) => {
    const shared = (nameCount.get(name) ?? 0) > 1;
    const folder = p.path?.trim() ?? '';
    const label = !shared ? name : folder ? `${name} (${folder})` : `${name} (no folder, #${p.id})`;
    return { p, name, shared, folder, label };
  });

  const labelCount = new Map<string, number>();
  for (const { label } of draft) labelCount.set(label, (labelCount.get(label) ?? 0) + 1);

  return draft
    .map(({ p, name, shared, folder, label }) => ({
      value: String(p.id),
      // Same name and same folder: only the id is left to tell them apart.
      label:
        shared && folder && (labelCount.get(label) ?? 0) > 1
          ? `${name} (${folder}, #${p.id})`
          : label,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
