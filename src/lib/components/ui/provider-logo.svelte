<!--
	ProviderLogo - the brand mark of an agent provider or model engine, by its id.
	Marks that are dark in their own colours (Cursor, OpenAI, Ollama) use `currentColor`, so they
	follow the theme; the rest keep their brand colours. An id with no mark draws a generic robot,
	so a row never loses its alignment. `portal` is the Agent Platform, with its own mark
(`static/agent-platform.svg`). Decorative: the name always sits beside it, or a title does.
-->

<script lang="ts">
  import type { Component } from 'svelte';
  import { cn } from '$lib/utils';
  import Robot from '~icons/fa6-solid/robot';
  import Claude from '~icons/logos/claude-icon';
  import Antigravity from '~icons/logos/antigravity';
  import Gemini from '~icons/logos/google-gemini-icon';
  import Mistral from '~icons/logos/mistral-ai-icon';
  import DeepSeek from '~icons/logos/deepseek-icon';
  import Copilot from '~icons/logos/github-copilot';
  import Cursor from '~icons/simple-icons/cursor';
  import OpenAI from '~icons/simple-icons/openai';
  import Ollama from '~icons/simple-icons/ollama';

  type Logo = Component<{ class?: string }>;

  // Agent backend ids (`agents/*.rs`), then the Agent Platform engines Portal serves models from.
  const LOGOS = new Map<string, Logo>([
    ['claude-code', Claude],
    ['anthropic', Claude],
    ['antigravity', Antigravity],
    ['gemini', Gemini],
    ['cursor', Cursor],
    ['codex', OpenAI],
    ['openai', OpenAI],
    ['ollama', Ollama],
    ['mistral', Mistral],
    ['deepseek', DeepSeek],
    ['github-copilot', Copilot],
    ['copilot', Copilot],
  ]);

  interface Props {
    /** A backend id (`claude-code`, `antigravity`, `cursor`, …), an engine id, or `portal`. */
    id: string;
    class?: string;
  }

  let { id, class: className = '' }: Props = $props();

  const Logo = $derived(LOGOS.get(id.toLowerCase()) ?? Robot);
  const isPortal = $derived(id === 'portal');
</script>

{#if isPortal}
  <img
    src="/agent-platform.svg"
    alt=""
    aria-hidden="true"
    class={cn('size-4 shrink-0 rounded-sm', className)}
  />
{:else}
  <Logo class={cn('size-4 shrink-0', className)} />
{/if}
