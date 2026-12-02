/**
 * State and handlers for the create/update project form. Construct it during
 * component init — it registers onMount. Props are read through `getProps` so
 * they stay reactive.
 */
import { onMount } from 'svelte';
import { invokeClient } from '$lib/utils/invokeClient';
import { logger } from '$lib/domains/shared/services/logger';
import { isTauriEnvironment } from '$lib/utils/tauri';
import type { CreateProjectRequest } from '$lib/domains/projects/types';
import { ideService, type Framework } from '$lib/domains/ide';
import { packageManagerService, type PackageManager } from '$lib/domains/package_managers';
import { languageService, type Language } from '$lib/domains/languages';
import { patternCollector, suggestionEngine, type Suggestion } from '$lib/domains/learning';
import { extractContext } from '$lib/domains/projects/services/projectService';

const log = logger.createScoped('ProjectForm');

/** A field this form prefilled from a past project, and the pattern that supplied it. */
interface LearnedFill<T> {
  patternId: number;
  value: T;
}

/** "a", "a and b", "a, b and c" — for the notice naming the fields we prefilled. */
function formatList(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** First suggestion carrying a usable string for `key`, in rank order. */
function pickString(suggestions: Suggestion[], key: string): LearnedFill<string> | null {
  for (const s of suggestions) {
    const value = s.pattern_data[key];
    if (typeof value === 'string' && value.trim()) {
      return { patternId: s.pattern_id, value };
    }
  }
  return null;
}

/** First suggestion carrying a usable number for `key`, in rank order. */
function pickNumber(suggestions: Suggestion[], key: string): LearnedFill<number> | null {
  for (const s of suggestions) {
    const value = s.pattern_data[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      return { patternId: s.pattern_id, value };
    }
  }
  return null;
}

interface ProjectAnalysis {
  name: string;
  frameworks: string[]; // Multiple frameworks detected
  languages: string[]; // Multiple languages detected
  package_managers: string[]; // Multiple package managers detected
  build_command: string | null;
  start_command: string | null;
  test_command: string | null;
  output_directory: string | null;
  dev_port: number | null;
  prod_port: number | null;
}

interface FormProps {
  projectId?: number;
  initialData: Partial<CreateProjectRequest>;
  onSubmit: (data: CreateProjectRequest) => Promise<void>;
}

const toStrings = (ids?: number[]) => (ids || []).map((id) => id.toString());
const toIds = (values: string[]) => values.map((v) => parseInt(v, 10)).filter((id) => !isNaN(id));

/** Ids of the entities whose name matches a detected name, as MultiSelect value strings. */
function matchIds(names: string[], list: { id: number; name: string }[]): string[] {
  const ids = new Set<number>();
  for (const n of names) {
    const found = list.find((e) => e.name.toLowerCase() === n.toLowerCase());
    if (found) ids.add(found.id);
  }
  return [...ids].map((id) => id.toString());
}

export class ProjectFormState {
  // Check if running in Tauri environment (backend-dependent features require this)
  isTauri = isTauriEnvironment();

  name = $state('');
  description = $state('');
  path = $state('');
  frameworkValueStrings = $state<string[]>([]);
  packageManagerValueStrings = $state<string[]>([]);
  languageValueStrings = $state<string[]>([]);

  frameworkIds = $derived(toIds(this.frameworkValueStrings));
  packageManagerIds = $derived(toIds(this.packageManagerValueStrings));
  languageIds = $derived(toIds(this.languageValueStrings));

  // Entity lists
  frameworks = $state<Framework[]>([]);
  packageManagers = $state<PackageManager[]>([]);
  languages = $state<Language[]>([]);
  isLoadingEntities = $state(false);

  error = $state('');
  success = $state('');
  isAnalyzing = $state(false);

  detectedCommands = $state<{
    build_command?: string;
    start_command?: string;
    test_command?: string;
    output_directory?: string;
    dev_port?: number;
    prod_port?: number;
  }>({});

  /**
   * Fields filled from past projects rather than from disk, keyed by field name.
   * handleSubmit reads this to tell the learning store whether each guess survived
   * to submission, which is what moves a pattern's success_rate off its default.
   */
  private learnedFills = new Map<string, LearnedFill<string | number>>();

  /** Field names currently showing a value taken from a past project, for the form's hints. */
  learnedFields = $state<string[]>([]);

  constructor(private getProps: () => FormProps) {
    const initialData = getProps().initialData;
    this.name = initialData.name || '';
    this.description = initialData.description || '';
    this.path = initialData.path || '';
    this.frameworkValueStrings = toStrings(initialData.framework_ids);
    this.packageManagerValueStrings = toStrings(initialData.package_manager_ids);
    this.languageValueStrings = toStrings(initialData.language_ids);
    this.detectedCommands = {
      build_command: initialData.build_command,
      start_command: initialData.start_command,
      test_command: initialData.test_command,
      output_directory: initialData.output_directory,
      dev_port: initialData.dev_port,
      prod_port: initialData.prod_port,
    };

    // Set up breadcrumbs on mount
    onMount(async () => {
      const projectId = getProps().projectId;
      if (projectId) {
        // This is an update form
        log.info('Initializing project update form', { projectId });
      } else {
        // This is a create form
        log.info('Initializing project create form');
      }
      await this.loadEntities();
    });
  }

  async loadEntities() {
    this.isLoadingEntities = true;
    try {
      await Promise.all([this.loadFrameworks(), this.loadPackageManagers(), this.loadLanguages()]);
    } catch (error) {
      log.warn('Failed to load entities', { error });
    } finally {
      this.isLoadingEntities = false;
    }
  }

  async loadFrameworks() {
    try {
      this.frameworks = await ideService.getAllFrameworks();
    } catch (error) {
      log.warn('Failed to load frameworks', { error });
    }
  }

  async loadPackageManagers() {
    try {
      this.packageManagers = await packageManagerService.getAllPackageManagers();
    } catch (error) {
      log.warn('Failed to load package managers', { error });
    }
  }

  async loadLanguages() {
    try {
      this.languages = await languageService.getAllLanguages();
    } catch (error) {
      log.warn('Failed to load languages', { error });
    }
  }

  handlePathChange = async (newPath: string) => {
    this.path = newPath;

    if (newPath.trim()) {
      await this.analyzeProject(newPath);
    }
  };

  async analyzeProject(projectPath: string, forceSync = false) {
    try {
      this.isAnalyzing = true;
      this.error = '';

      log.info('Analyzing project directory', { path: projectPath, forceSync });

      const analysis: ProjectAnalysis = await invokeClient.post<ProjectAnalysis>(
        'analyze_project_directory',
        {
          path: projectPath,
        }
      );

      log.info('Project analysis completed', analysis);

      // Auto-populate form fields
      if (forceSync || !this.name.trim()) {
        this.name = analysis.name;
      }

      // Always update these fields when syncing; otherwise only fill the empty ones
      if (forceSync || this.frameworkValueStrings.length === 0) {
        if (forceSync || analysis.frameworks.length > 0)
          this.frameworkValueStrings = matchIds(analysis.frameworks, this.frameworks);
      }
      if (forceSync || this.packageManagerValueStrings.length === 0) {
        if (forceSync || analysis.package_managers.length > 0)
          this.packageManagerValueStrings = matchIds(
            analysis.package_managers,
            this.packageManagers
          );
      }
      if (forceSync || this.languageValueStrings.length === 0) {
        if (forceSync || analysis.languages.length > 0)
          this.languageValueStrings = matchIds(analysis.languages, this.languages);
      }

      const fromDisk = {
        build_command: analysis.build_command ?? undefined,
        start_command: analysis.start_command ?? undefined,
        test_command: analysis.test_command ?? undefined,
        output_directory: analysis.output_directory ?? undefined,
        dev_port: analysis.dev_port ?? undefined,
        prod_port: analysis.prod_port ?? undefined,
      };

      // A value borrowed from a past project is not the user's input, so drop it before
      // merging: this path's own detection, and a fresh lookup, should get to replace it.
      const kept: Partial<typeof fromDisk> = { ...this.detectedCommands };
      for (const field of this.learnedFields) {
        delete kept[field as keyof typeof kept];
      }

      // An explicit sync takes whatever disk says; otherwise detection only fills what is
      // still blank, so re-picking a path does not discard commands the user typed.
      this.detectedCommands = forceSync
        ? fromDisk
        : {
            build_command: kept.build_command ?? fromDisk.build_command,
            start_command: kept.start_command ?? fromDisk.start_command,
            test_command: kept.test_command ?? fromDisk.test_command,
            output_directory: kept.output_directory ?? fromDisk.output_directory,
            dev_port: kept.dev_port ?? fromDisk.dev_port,
            prod_port: kept.prod_port ?? fromDisk.prod_port,
          };

      // What the directory could not tell us, past projects sometimes can.
      const learned = await this.applyLearnedDefaults();

      const detected = forceSync
        ? 'Project properties synced successfully!'
        : 'Project properties auto-detected successfully!';
      this.success =
        learned.length > 0
          ? `${detected} Filled ${formatList(learned)} from your past projects.`
          : detected;

      // Clear success message after 3 seconds
      setTimeout(() => {
        this.success = '';
      }, 3000);
    } catch (err) {
      log.error('Failed to analyze project', err);
      this.error = 'Failed to analyze project directory. Please check the path and try again.';
    } finally {
      this.isAnalyzing = false;
    }
  }

  handleSync = async () => {
    if (this.path.trim()) {
      await this.analyzeProject(this.path, true);
    } else {
      this.error = 'Please select a project path first.';
    }
  };

  /** Names of the first selected framework and package manager, for the learning context. */
  private selectedNames(): { framework: string | null; packageManager: string | null } {
    const framework = this.frameworks.find((f) => this.frameworkIds.includes(f.id))?.name ?? null;
    const packageManager =
      this.packageManagers.find((p) => this.packageManagerIds.includes(p.id))?.name ?? null;
    return { framework, packageManager };
  }

  /**
   * Fill the commands and port that directory analysis left empty from what the user
   * chose on past projects with the same framework and package manager. Never
   * overwrites a detected or hand-entered value — disk beats history. Returns the
   * human-readable names of the fields it filled, for the notice.
   */
  private async applyLearnedDefaults(): Promise<string[]> {
    // The update form already carries the project's own values; nothing to guess.
    if (this.getProps().projectId) return [];

    this.learnedFills.clear();
    this.learnedFields = [];

    const { framework, packageManager } = this.selectedNames();
    const context = extractContext(framework, packageManager);

    let suggestions: Suggestion[];
    try {
      suggestions = await suggestionEngine.getContextualSuggestions('config', context);
    } catch (error) {
      log.warn('Could not read learned project defaults', { error });
      return [];
    }
    if (suggestions.length === 0) return [];

    const next = { ...this.detectedCommands };
    const filled: string[] = [];

    if (!next.build_command) {
      const hit = pickString(suggestions, 'build_command');
      if (hit) {
        next.build_command = hit.value;
        this.learnedFills.set('build_command', hit);
        filled.push('the build command');
      }
    }
    if (!next.start_command) {
      const hit = pickString(suggestions, 'start_command');
      if (hit) {
        next.start_command = hit.value;
        this.learnedFills.set('start_command', hit);
        filled.push('the start command');
      }
    }
    if (next.dev_port === undefined) {
      const hit = pickNumber(suggestions, 'dev_port');
      if (hit) {
        next.dev_port = hit.value;
        this.learnedFills.set('dev_port', hit);
        filled.push('the dev port');
      }
    }

    if (filled.length > 0) {
      this.detectedCommands = next;
      this.learnedFields = [...this.learnedFills.keys()];
      log.info('Applied learned project defaults', { context, filled });
    }
    return filled;
  }

  /**
   * True while this field still shows the value carried over from a past project.
   * Goes false as soon as the user edits it, so the hint never mislabels their own value.
   */
  isLearned = (field: 'build_command' | 'start_command' | 'dev_port') => {
    if (!this.learnedFields.includes(field)) return false;
    return this.detectedCommands[field] === this.learnedFills.get(field)?.value;
  };

  /**
   * Tell the learning store which prefilled guesses the user kept and which they
   * replaced. Rejections are the only thing that moves success_rate below 1.0, so
   * without this the suggestion ranking stays flat.
   */
  private async reportLearnedFills() {
    if (this.learnedFills.size === 0) return;

    const c = this.detectedCommands;
    const submitted: Record<string, string | number | undefined> = {
      build_command: c.build_command,
      start_command: c.start_command,
      dev_port: c.dev_port,
    };

    for (const [field, fill] of this.learnedFills) {
      if (submitted[field] === fill.value) {
        await suggestionEngine.recordSuggestionAccepted(fill.patternId);
      } else {
        await suggestionEngine.recordSuggestionRejected(fill.patternId);
      }
    }
    this.learnedFills.clear();
    this.learnedFields = [];
  }

  /** Record the setup the user actually settled on, so the next project can reuse it. */
  private async recordSetup() {
    const { framework, packageManager } = this.selectedNames();
    const c = this.detectedCommands;
    await patternCollector.collectProjectSetupPattern(
      {
        framework,
        packageManager,
        buildCommand: c.build_command ?? null,
        startCommand: c.start_command ?? null,
        devPort: c.dev_port ?? null,
      },
      extractContext(framework, packageManager)
    );
  }

  handleSubmit = async (event: SubmitEvent) => {
    event.preventDefault();

    if (!this.name.trim() || !this.path.trim()) {
      this.error = 'Please fill in all required fields.';
      return;
    }

    try {
      this.error = '';
      this.success = '';

      const c = this.detectedCommands;
      const projectData: CreateProjectRequest = {
        name: this.name.trim(),
        description: this.description.trim() || undefined,
        path: this.path.trim(),
        framework_ids: this.frameworkIds,
        package_manager_ids: this.packageManagerIds,
        language_ids: this.languageIds,
        build_command: c.build_command,
        start_command: c.start_command,
        test_command: c.test_command,
        output_directory: c.output_directory,
        dev_port: c.dev_port,
        prod_port: c.prod_port,
      };

      await this.getProps().onSubmit(projectData);

      // Learning is best-effort bookkeeping: it must never fail a saved project.
      if (!this.getProps().projectId) {
        try {
          await this.reportLearnedFills();
          await this.recordSetup();
        } catch (error) {
          log.warn('Failed to record project setup for learning', { error });
        }
      }
    } catch (err) {
      log.error('Failed to submit project form', err);
      this.error =
        err instanceof Error && err.message
          ? err.message
          : 'Failed to save project. Please try again.';
    }
  };
}
