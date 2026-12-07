/**
 * Icon registry for resolving framework, package manager, and language icons.
 * Each entity type has its own ID namespace in the database.
 * The tables are reactive: a `$derived` that resolves before they load re-runs when they do.
 */

import { SvelteMap } from 'svelte/reactivity';
import { ideService } from '$lib/domains/ide';
import { packageManagerService } from '$lib/domains/package_managers';
import { languageService } from '$lib/domains/languages';
import type { Project } from '$lib/domains/projects/types';
import { getProjectFramework, getProjectPackageManager } from '$lib/domains/projects/utils/display';
import { toast } from '$lib/utils/toast';

export interface ResolvedTechIcon {
  name: string;
  icon: string;
  icon_type: 'devicon' | 'file';
}

const FALLBACK_ICONS: Record<string, ResolvedTechIcon> = {
  react: { name: 'React', icon: 'logos:react', icon_type: 'devicon' },
  vue: { name: 'Vue', icon: 'logos:vue', icon_type: 'devicon' },
  angular: { name: 'Angular', icon: 'logos:angular-icon', icon_type: 'devicon' },
  svelte: { name: 'Svelte', icon: 'logos:svelte-icon', icon_type: 'devicon' },
  'next.js': { name: 'Next.js', icon: 'logos:nextjs-icon', icon_type: 'devicon' },
  nuxt: { name: 'Nuxt', icon: 'logos:nuxt-icon', icon_type: 'devicon' },
  'node.js': { name: 'Node.js', icon: 'logos:nodejs-icon', icon_type: 'devicon' },
  express: { name: 'Express', icon: 'logos:express', icon_type: 'devicon' },
  fastapi: { name: 'FastAPI', icon: 'logos:fastapi-icon', icon_type: 'devicon' },
  django: { name: 'Django', icon: 'logos:django-icon', icon_type: 'devicon' },
  flask: { name: 'Flask', icon: 'logos:flask', icon_type: 'devicon' },
  laravel: { name: 'Laravel', icon: 'logos:laravel', icon_type: 'devicon' },
  spring: { name: 'Spring', icon: 'logos:spring-icon', icon_type: 'devicon' },
  rails: { name: 'Rails', icon: 'logos:rails', icon_type: 'devicon' },
  flutter: { name: 'Flutter', icon: 'logos:flutter', icon_type: 'devicon' },
  electron: { name: 'Electron', icon: 'logos:electron', icon_type: 'devicon' },
  tauri: { name: 'Tauri', icon: 'logos:tauri', icon_type: 'devicon' },
  python: { name: 'Python', icon: 'logos:python', icon_type: 'devicon' },
  java: { name: 'Java', icon: 'logos:java', icon_type: 'devicon' },
  go: { name: 'Go', icon: 'logos:go', icon_type: 'devicon' },
  rust: { name: 'Rust', icon: 'logos:rust', icon_type: 'devicon' },
  php: { name: 'PHP', icon: 'logos:php', icon_type: 'devicon' },
  ruby: { name: 'Ruby', icon: 'logos:ruby', icon_type: 'devicon' },
  swift: { name: 'Swift', icon: 'logos:swift', icon_type: 'devicon' },
  html: { name: 'HTML', icon: 'logos:html-5', icon_type: 'devicon' },
  css: { name: 'CSS', icon: 'logos:css-3', icon_type: 'devicon' },
  'c#': { name: 'C#', icon: 'logos:c-sharp', icon_type: 'devicon' },
  typescript: {
    name: 'TypeScript',
    icon: 'logos:typescript-icon',
    icon_type: 'devicon',
  },
  javascript: {
    name: 'JavaScript',
    icon: 'logos:javascript',
    icon_type: 'devicon',
  },
  npm: { name: 'npm', icon: 'logos:npm-icon', icon_type: 'devicon' },
  yarn: { name: 'yarn', icon: 'logos:yarn', icon_type: 'devicon' },
  pnpm: { name: 'pnpm', icon: 'logos:pnpm', icon_type: 'devicon' },
  bun: { name: 'bun', icon: 'logos:bun', icon_type: 'devicon' },
  pip: { name: 'pip', icon: 'logos:python', icon_type: 'devicon' },
  cargo: { name: 'cargo', icon: 'logos:rust', icon_type: 'devicon' },
  composer: { name: 'composer', icon: 'logos:composer', icon_type: 'devicon' },
  maven: { name: 'maven', icon: 'logos:maven', icon_type: 'devicon' },
  gradle: { name: 'gradle', icon: 'logos:gradle', icon_type: 'devicon' },
};

type EntityKind = 'framework' | 'packageManager' | 'language';

class ProjectIconRegistry {
  private frameworksById = new SvelteMap<number, ResolvedTechIcon>();
  private frameworksByName = new SvelteMap<string, ResolvedTechIcon>();
  private packageManagersById = new SvelteMap<number, ResolvedTechIcon>();
  private packageManagersByName = new SvelteMap<string, ResolvedTechIcon>();
  private languagesById = new SvelteMap<number, ResolvedTechIcon>();
  private languagesByName = new SvelteMap<string, ResolvedTechIcon>();
  private loaded = false;
  private loading: Promise<void> | null = null;
  private status = new SvelteMap<'settled', boolean>();
  private failureToast: string | undefined;
  private rereadFor = new Set<number>();

  /** A read has finished, well or badly, and none is in flight. Reactive. */
  get settled(): boolean {
    return this.status.get('settled') ?? false;
  }

  private toResolved(item: {
    name: string;
    icon: string;
    icon_type?: 'devicon' | 'file';
  }): ResolvedTechIcon {
    // Rows added by stack detection can have no icon of their own.
    const icon = item.icon || FALLBACK_ICONS[item.name.toLowerCase()]?.icon || '';
    return {
      name: item.name,
      icon,
      icon_type: item.icon
        ? (item.icon_type ?? (icon.includes(':') ? 'devicon' : 'file'))
        : 'devicon',
    };
  }

  private registerItem(
    kind: EntityKind,
    item: {
      id?: number;
      name: string;
      icon: string;
      icon_type?: 'devicon' | 'file';
    },
    overwrite = false
  ) {
    const resolved = this.toResolved(item);
    const nameKey = item.name.toLowerCase();

    const { byId, byName } = this.mapsFor(kind);

    if (overwrite || !byName.has(nameKey)) {
      byName.set(nameKey, resolved);
    }
    if (item.id !== undefined && (overwrite || !byId.has(item.id))) {
      byId.set(item.id, resolved);
    }
  }

  private mapsFor(kind: EntityKind): {
    byId: Map<number, ResolvedTechIcon>;
    byName: Map<string, ResolvedTechIcon>;
  } {
    switch (kind) {
      case 'framework':
        return {
          byId: this.frameworksById,
          byName: this.frameworksByName,
        };
      case 'packageManager':
        return {
          byId: this.packageManagersById,
          byName: this.packageManagersByName,
        };
      case 'language':
        return {
          byId: this.languagesById,
          byName: this.languagesByName,
        };
    }
  }

  /** Re-read the tables: a scan or re-detect may have added rows (e.g. `Android`). */
  async reload(): Promise<void> {
    if (this.loading) await this.loading;
    this.loaded = false;
    await this.ensureLoaded();
  }

  async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    if (this.loading) {
      await this.loading;
      return;
    }

    this.loading = this.load();
    await this.loading;
  }

  /**
   * `ensureLoaded`, plus a re-read when the project has a package manager added since: one
   * per unknown id, so an id that is not in the table does not re-read on every call.
   */
  async ensureNames(project: Project): Promise<void> {
    await this.ensureLoaded();
    const unnamed = (project.package_manager_ids ?? [])
      .map(Number)
      .filter((id) => !this.packageManagersById.has(id) && !this.rereadFor.has(id));
    // Nothing new, or no good read to go beyond: just wait for any read in flight.
    if (!unnamed.length || !this.loaded) return void (await this.loading);

    unnamed.forEach((id) => this.rereadFor.add(id));
    await this.reload();
    // A failed read says nothing about the id: let a later call try again.
    if (!this.loaded) unnamed.forEach((id) => this.rereadFor.delete(id));
  }

  private async load(): Promise<void> {
    this.status.set('settled', false);
    const failures: unknown[] = [];
    const orEmpty = (error: unknown): never[] => {
      failures.push(error);
      return [];
    };

    try {
      const [
        frameworks,
        frameworkGroups,
        packageManagers,
        packageManagerGroups,
        languages,
        languageGroups,
      ] = await Promise.all([
        ideService.getAllFrameworks().catch(orEmpty),
        ideService.getSuggestedFrameworks().catch(orEmpty),
        packageManagerService.getAllPackageManagers().catch(orEmpty),
        packageManagerService.getSuggestedPackageManagers().catch(orEmpty),
        languageService.getAllLanguages().catch(orEmpty),
        languageService.getSuggestedLanguages().catch(orEmpty),
      ]);

      for (const framework of frameworks) {
        this.registerItem('framework', framework, true);
      }
      for (const group of frameworkGroups) {
        for (const framework of group.frameworks) {
          this.registerItem('framework', framework);
        }
      }

      for (const packageManager of packageManagers) {
        this.registerItem('packageManager', packageManager, true);
      }
      for (const group of packageManagerGroups) {
        for (const packageManager of group.package_managers) {
          this.registerItem('packageManager', packageManager);
        }
      }

      for (const language of languages) {
        this.registerItem('language', language, true);
      }
      for (const group of languageGroups) {
        for (const language of group.languages) {
          this.registerItem('language', language);
        }
      }

      // A failed read is retried by the next `ensureLoaded`.
      this.loaded = failures.length === 0;
      this.reportFailures(failures);
    } finally {
      this.loading = null;
      this.status.set('settled', true);
    }
  }

  /** One toast at a time (it is also what logs it); a good read takes it down. */
  private reportFailures([first]: unknown[]): void {
    if (this.failureToast) toast.dismiss(this.failureToast);
    this.failureToast = first
      ? toast.error(
          'Could not read the tech stack lists',
          `Actions may fall back to npm. ${first instanceof Error ? first.message : String(first)}`
        )
      : undefined;
  }

  private resolveByIds(kind: EntityKind, ids: number[] | undefined): ResolvedTechIcon[] {
    if (!ids?.length) return [];

    const { byId } = this.mapsFor(kind);
    const seen = new Set<string>();
    const resolved: ResolvedTechIcon[] = [];

    for (const rawId of ids) {
      const id = Number(rawId);
      if (!Number.isFinite(id)) continue;

      const icon = byId.get(id);
      if (icon && !seen.has(icon.name.toLowerCase())) {
        seen.add(icon.name.toLowerCase());
        resolved.push(icon);
      }
    }

    return resolved;
  }

  private resolveByName(kind: EntityKind, name: string | undefined): ResolvedTechIcon | undefined {
    if (!name) return undefined;

    const { byName } = this.mapsFor(kind);
    return byName.get(name.toLowerCase()) ?? FALLBACK_ICONS[name.toLowerCase()];
  }

  resolvePrimaryFramework(project: Project): ResolvedTechIcon | undefined {
    const fromIds = this.resolveByIds('framework', project.framework_ids);
    if (fromIds.length > 0) return fromIds[0];

    return this.resolveByName('framework', getProjectFramework(project));
  }

  resolveFrameworks(project: Project): ResolvedTechIcon[] {
    const fromIds = this.resolveByIds('framework', project.framework_ids);
    if (fromIds.length > 0) return fromIds;

    const resolved = this.resolveByName('framework', getProjectFramework(project));
    return resolved ? [resolved] : [];
  }

  resolvePackageManagers(project: Project): ResolvedTechIcon[] {
    const fromIds = this.resolveByIds('packageManager', project.package_manager_ids);
    if (fromIds.length > 0) return fromIds;

    const resolved = this.resolveByName('packageManager', getProjectPackageManager(project));
    return resolved ? [resolved] : [];
  }

  resolveLanguages(project: Project): ResolvedTechIcon[] {
    return this.resolveByIds('language', project.language_ids);
  }
}

export const projectIconRegistry = new ProjectIconRegistry();
