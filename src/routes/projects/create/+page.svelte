<!--
	Project creation page - Uses unified ProjectForm component
	Provides a better UX with auto-detection of project properties
-->

<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import ProjectForm from '$lib/components/projects/ProjectForm.svelte';
  import { projectService } from '$lib/domains/projects/services/projectService';
  import { logger } from '$lib/domains/shared/services/logger';
  import type { CreateProjectRequest } from '$lib/domains/projects/types';
  import { breadcrumbActions } from '$lib/domains/shared/stores/breadcrumbStore';
  import { PageHeader } from '$lib/components/shell';
  import { toast } from '$lib/utils/toast';

  const log = logger.createScoped('ProjectCreatePage');

  // Set up breadcrumbs on mount
  onMount(() => {
    breadcrumbActions.setCreateProjectBreadcrumbs();
  });

  // Form state
  let isLoading = $state(false);

  async function handleSubmit(data: CreateProjectRequest) {
    try {
      isLoading = true;
      const project = await projectService.createProject(data);

      // Land on the new project: in the full list it sorts far from the top.
      toast.success(`${project.name} added`);
      goto(`/projects/${project.id}`);
    } catch (err) {
      log.error('Failed to create project', err);
      throw err; // Let the form handle the error display
    } finally {
      isLoading = false;
    }
  }

  function handleCancel() {
    goto('/projects');
  }
</script>

<div class="space-y-6">
  <PageHeader title="New project" />

  <ProjectForm onSubmit={handleSubmit} onCancel={handleCancel} {isLoading} />
</div>
