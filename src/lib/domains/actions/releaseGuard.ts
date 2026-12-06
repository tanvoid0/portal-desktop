/**
 * The Actions catalog runs a command without the Release tab's bump, env or dry-run
 * setting, so some runs there can publish for real (QA-201). Says which need a confirm.
 */

import type { UnifiedAction, UnifiedWorkflow } from './types';
import type { ActionCatalog } from './resolver';

export interface ReleaseRisk {
  kind: 'workflow' | 'action';
  name: string;
}

// `_`, `-`, `:` and `.` separate words here, so `\b` is not enough.
const SAYS_IT_PUBLISHES = /(?<![a-z])(publish|release|deploy|push|tag|ship|upload)(?![a-z])/i;

/**
 * Steps of a ship workflow that may publish: those nothing builds on, and any whose
 * id, name or command says so. A rehearsal running the same step proves nothing, since
 * it may rely on a dry-run setting that is not set here.
 */
function publishingSteps(ship: UnifiedWorkflow, actions: UnifiedAction[]): string[] {
  const needed = new Set(ship.steps.flatMap((s) => s.needs ?? []));
  // Without any `needs`, steps run as listed and only the last one is built on by none.
  const last = ship.steps.at(-1)?.action;
  return ship.steps
    .map((s) => s.action)
    .filter((id) => {
      const final = needed.size ? !needed.has(id) : id === last;
      const action = actions.find((a) => a.id === id);
      // cargo's `--release` is a build profile, not a release.
      const command = action?.command?.replace(/--release\b/g, '');
      return final || SAYS_IT_PUBLISHES.test(`${id} ${action?.name} ${command}`);
    });
}

export function releaseRisk(
  catalog: Pick<ActionCatalog, 'release' | 'workflows' | 'actions' | 'skippedWorkflows'>,
  target: string | string[]
): ReleaseRisk | null {
  const { release, workflows, actions, skippedWorkflows = [] } = catalog;
  if (!release) return null;
  const find = (id?: string) => workflows.find((w) => w.id === id);
  const pairs = [release, release.server].filter((p) => !!p);

  // A workflow wins over an action of the same id, as in `actionsService.run`.
  const workflow = typeof target === 'string' ? find(target) : undefined;
  if (workflow && pairs.some((p) => p.ship === workflow.id || p.rehearse === workflow.id)) {
    return { kind: 'workflow', name: workflow.name };
  }

  const publishing = new Set(
    pairs.flatMap((p) => {
      // A ship workflow that could not load still says which actions publish.
      const ship = find(p.ship) ?? skippedWorkflows.find((w) => w.id === p.ship);
      return ship ? publishingSteps(ship, actions) : [];
    })
  );
  const running = workflow ? workflow.steps.map((s) => s.action) : [target].flat();
  const hit = running.find((id) => publishing.has(id));
  if (!hit) return null;
  return { kind: 'action', name: actions.find((a) => a.id === hit)?.name ?? hit };
}
