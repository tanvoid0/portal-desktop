<script lang="ts">
  import { Badge } from '$lib/components/ui/badge';
  import {
    MenuAction as SidebarMenuAction,
    MenuButton as SidebarMenuButton,
    Menu as SidebarMenu,
    MenuItem as SidebarMenuItem,
    MenuSub,
    MenuSubButton,
    MenuSubItem,
  } from '$lib/components/ui/sidebar';
  import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
  } from '$lib/components/ui/collapsible';
  import ChevronDown from '~icons/fa6-solid/chevron-down';
  import NavIcon from './nav-icon.svelte';
  import { sidebarTooltipProps } from './sidebar-tooltip.svelte';
  import type { NavItem, NavSection } from './nav-types';

  interface Props {
    sections: NavSection[];
    currentPath: string;
  }

  let { sections = [], currentPath }: Props = $props();

  let submenuExpanded = $state<Record<string, boolean>>({});

  function isNavItemActive(url: string, path: string): boolean {
    if (path === url) return true;
    if (url === '/') return false;
    return path.startsWith(`${url}/`);
  }

  function isSubmenuActive(item: NavItem, path: string): boolean {
    if (isNavItemActive(item.url, path)) return true;
    return item.submenu?.some((sub) => isNavItemActive(sub.url, path)) ?? false;
  }

  /**
   * Open by default while you are inside the section, but an explicit collapse
   * wins — pinning it open left the chevron looking operable and doing nothing.
   * The parent stays highlighted when collapsed, so location is still visible.
   */
  function isSubmenuExpanded(item: NavItem): boolean {
    return submenuExpanded[item.url] ?? isSubmenuActive(item, currentPath);
  }

  function handleSubmenuOpenChange(item: NavItem, open: boolean) {
    submenuExpanded = { ...submenuExpanded, [item.url]: open };
  }

  function expandOnNavigate(item: NavItem) {
    submenuExpanded = { ...submenuExpanded, [item.url]: true };
  }
</script>

{#each sections as section}
  <div class="px-3 py-2">
    <h2
      class="mb-1 px-2 text-xs font-semibold tracking-wider text-sidebar-foreground/60 uppercase group-data-[collapsible=icon]:hidden"
    >
      {section.title}
    </h2>
    <!-- A real <ul>: the entries below are <li>, and an <li> with no <ul> parent
         falls outside Tailwind's list reset and draws a browser-default bullet. -->
    <SidebarMenu>
      {#each section.items as item}
        {#if item.submenu && item.submenu.length > 0}
          <Collapsible
            open={isSubmenuExpanded(item)}
            onOpenChange={(open) => handleSubmenuOpenChange(item, open)}
            class="group/collapsible"
          >
            {#snippet child({ props })}
              <SidebarMenuItem {...props}>
                <SidebarMenuButton
                  size="lg"
                  isActive={isSubmenuActive(item, currentPath)}
                  tooltipContent={item.title}
                  tooltipContentProps={sidebarTooltipProps}
                >
                  {#snippet child({ props })}
                    <a {...props} href={item.url} onclick={() => expandOnNavigate(item)}>
                      <NavIcon icon={item.icon} />
                      <span class="group-data-[collapsible=icon]:hidden">{item.title}</span>
                      {#if item.badge}
                        <Badge
                          variant="secondary"
                          title={item.badgeTitle}
                          class="mr-6 ml-auto text-xs group-data-[collapsible=icon]:hidden"
                        >
                          {item.badge}
                        </Badge>
                      {/if}
                    </a>
                  {/snippet}
                </SidebarMenuButton>
                <CollapsibleTrigger>
                  {#snippet child({ props })}
                    <SidebarMenuAction {...props} aria-label="Toggle {item.title} submenu">
                      <ChevronDown
                        class="transition-transform group-data-[state=open]/collapsible:rotate-180"
                      />
                    </SidebarMenuAction>
                  {/snippet}
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <MenuSub>
                    {#each item.submenu as subItem}
                      <MenuSubItem>
                        <MenuSubButton
                          isActive={isNavItemActive(subItem.url, currentPath)}
                          href={subItem.url}
                        >
                          <NavIcon icon={subItem.icon} />
                          <span>{subItem.title}</span>
                        </MenuSubButton>
                      </MenuSubItem>
                    {/each}
                  </MenuSub>
                </CollapsibleContent>
              </SidebarMenuItem>
            {/snippet}
          </Collapsible>
        {:else}
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              isActive={isNavItemActive(item.url, currentPath)}
              tooltipContent={item.title}
              tooltipContentProps={sidebarTooltipProps}
            >
              {#snippet child({ props })}
                <a {...props} href={item.url}>
                  <NavIcon icon={item.icon} />
                  <span class="group-data-[collapsible=icon]:hidden">{item.title}</span>
                  {#if item.badge}
                    <Badge
                      variant="secondary"
                      title={item.badgeTitle}
                      class="ml-auto text-xs group-data-[collapsible=icon]:hidden"
                    >
                      {item.badge}
                    </Badge>
                  {/if}
                </a>
              {/snippet}
            </SidebarMenuButton>
          </SidebarMenuItem>
        {/if}
      {/each}
    </SidebarMenu>
  </div>
{/each}
