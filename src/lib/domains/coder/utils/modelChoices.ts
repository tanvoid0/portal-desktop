import { PORTAL_PROVIDER, type ProviderOption } from '$lib/config/agents-tabs';
import type { BackendInfo } from '$lib/domains/agents/generated/BackendInfo';
import type { CatalogProvider } from '$lib/domains/ai/types/index.js';
import {
  modelsForCatalogProvider,
  selectableCatalogProviders,
} from '$lib/domains/ai/utils/catalog.js';

/** One pick in the new-thread composer: who runs the thread, and on what model. */
export interface ModelChoice {
  provider: string;
  /** Portal only: the Agent Platform engine (anthropic, ollama, …) that serves the model. */
  llmProvider: string | null;
  /** null = the provider's own default. */
  model: string | null;
}

export interface ModelItem extends ModelChoice {
  key: string;
  label: string;
}

export interface ModelGroup {
  key: string;
  heading: string;
  provider: string;
  llmProvider: string | null;
  items: ModelItem[];
  /** A typed id is offered as a pick: a backend's list, if it has one, is never all of them. */
  freeText: boolean;
}

export const DEFAULT_MODEL_LABEL = 'Default model';

export function choiceKey(c: ModelChoice): string {
  return `${c.provider}|${c.llmProvider ?? ''}|${c.model ?? ''}`;
}

function item(group: Omit<ModelGroup, 'items' | 'freeText'>, model: string | null, label?: string) {
  const choice = { provider: group.provider, llmProvider: group.llmProvider, model };
  return { ...choice, key: choiceKey(choice), label: label ?? model ?? DEFAULT_MODEL_LABEL };
}

/** The current pick stays listed even when its provider no longer reports it (an alias, a typed id). */
function withCurrent(group: ModelGroup, current: ModelChoice): ModelGroup {
  const ours = current.provider === group.provider && current.llmProvider === group.llmProvider;
  if (!ours || !current.model || group.items.some((i) => i.model === current.model)) return group;
  return { ...group, items: [item(group, current.model), ...group.items] };
}

function portalGroups(catalog: CatalogProvider[] | null, current: ModelChoice): ModelGroup[] {
  const engines = catalog ? selectableCatalogProviders(catalog) : [];
  if (engines.length === 0) {
    // No catalog (loading, or the platform is down): Portal is still a choice, on the model in use.
    const llm = current.provider === PORTAL_PROVIDER ? current.llmProvider : null;
    const head = {
      key: PORTAL_PROVIDER,
      heading: 'Portal',
      provider: PORTAL_PROVIDER,
      llmProvider: llm,
    };
    const model = current.provider === PORTAL_PROVIDER ? current.model : null;
    return [{ ...head, items: [item(head, model)], freeText: false }];
  }
  return engines.map((engine) => {
    const head = {
      key: `${PORTAL_PROVIDER}:${engine.id}`,
      heading: `Portal · ${engine.label}`,
      provider: PORTAL_PROVIDER,
      llmProvider: engine.id,
    };
    const items = modelsForCatalogProvider(catalog ?? [], engine.id).map((m) => item(head, m.id));
    return withCurrent({ ...head, items, freeText: false }, current);
  });
}

function backendGroup(
  option: ProviderOption,
  backends: readonly BackendInfo[],
  current: ModelChoice
): ModelGroup {
  const backend = backends.find((b) => b.id === option.id);
  const heading = backend && !backend.available ? `${option.label} · not installed` : option.label;
  const head = { key: option.id, heading, provider: option.id, llmProvider: null };
  const models = backend?.models ?? [];
  const items = [item(head, null), ...models.map((m) => item(head, m.id, m.label))];
  return withCurrent({ ...head, items, freeText: true }, current);
}

/**
 * Every provider a new thread can start on, each with its models: Portal's grouped by the Agent
 * Platform engine that serves them, then each agent backend (its default first).
 */
export function buildModelGroups(
  providers: readonly ProviderOption[],
  catalog: CatalogProvider[] | null,
  backends: readonly BackendInfo[],
  current: ModelChoice
): ModelGroup[] {
  return providers.flatMap((p) =>
    p.id === PORTAL_PROVIDER ? portalGroups(catalog, current) : [backendGroup(p, backends, current)]
  );
}

/**
 * Narrow to what the search matches: a group whose heading matches keeps every model. An agent
 * backend also offers the typed text itself as a model id.
 */
export function filterModelGroups(groups: readonly ModelGroup[], query: string): ModelGroup[] {
  const typed = query.trim();
  const q = typed.toLowerCase();
  if (!q) return [...groups];
  return groups.flatMap((g) => {
    const named = g.heading.toLowerCase().includes(q);
    const items = named
      ? [...g.items]
      : g.items.filter(
          (i) => i.label.toLowerCase().includes(q) || (i.model ?? '').toLowerCase().includes(q)
        );
    // Searching a provider's own name is not typing a model id.
    if (g.freeText && !named && !g.items.some((i) => i.model === typed)) {
      items.push({ ...item(g, typed), label: `Use "${typed}"` });
    }
    return items.length ? [{ ...g, items }] : [];
  });
}

/**
 * The trigger's text: the provider, then the model (or its default). An agent backend's model
 * reads as its list names it ("Sonnet", "Gemini 4 Hydrogen Medium"), the id only where the list
 * does not have it (a typed id, a list not loaded yet). Portal's catalog has ids only.
 */
export function choiceLabel(
  c: ModelChoice,
  providers: readonly ProviderOption[],
  backends: readonly BackendInfo[] = []
): string {
  const provider = providers.find((p) => p.id === c.provider)?.label ?? c.provider;
  const named = c.model
    ? backends.find((b) => b.id === c.provider)?.models.find((m) => m.id === c.model)?.label
    : undefined;
  return `${provider} · ${named || c.model || DEFAULT_MODEL_LABEL}`;
}
