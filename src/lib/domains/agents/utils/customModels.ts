import type { CustomModel } from '../generated';

/** Mirrors `custom_models.rs`, which stays the authority; this only answers before the round trip. */
export const MAX_CUSTOM_MODELS = 30;
export const MAX_CUSTOM_LABEL = 40;

/** What `check_model` lets through: nothing a shell reads, and not an option flag. */
const MODEL_ID = /^[A-Za-z0-9._:/@[\]][A-Za-z0-9._:\-/@[\]]*$/;

export type AddResult = { models: CustomModel[] } | { error: string };

/**
 * The provider's own ids with one more, or why not. `listed` is every id the provider already
 * offers (its own list and the user's ids): a repeat could never be picked apart in the dropdown.
 */
export function addCustomModel(
  current: readonly CustomModel[],
  listed: readonly string[],
  idInput: string,
  labelInput: string
): AddResult {
  const id = idInput.trim();
  const label = labelInput.trim();
  if (!id) return { error: 'Type a model id.' };
  if (!MODEL_ID.test(id)) {
    return {
      error: `'${id}' is not a model id. Use letters, digits and . _ : - / @ [ ], not starting with -.`,
    };
  }
  if (listed.includes(id) || current.some((m) => m.id === id)) {
    return { error: `'${id}' is already in the list.` };
  }
  if (current.length >= MAX_CUSTOM_MODELS) {
    return { error: `At most ${MAX_CUSTOM_MODELS} model ids per provider.` };
  }
  if ([...label].length > MAX_CUSTOM_LABEL) {
    return { error: `A name is at most ${MAX_CUSTOM_LABEL} characters.` };
  }
  return { models: [...current, { id, label: label || id }] };
}

export function removeCustomModel(current: readonly CustomModel[], id: string): CustomModel[] {
  return current.filter((m) => m.id !== id);
}

/** The ids a provider lists, for the repeat check: its models as the launcher gets them. */
export function listedIds(models: readonly { id: string }[] | undefined): string[] {
  return (models ?? []).map((m) => m.id);
}
