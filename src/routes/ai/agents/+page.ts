import { redirect } from '@sveltejs/kit';
import { agentTabPath } from '$lib/config/agents-tabs';
import type { PageLoad } from './$types';

// The Agents tab merged into Code; its sessions open on the one coder page.
export const load: PageLoad = ({ url }) => {
  const rest = url.search.replace(/^\?/, '');
  // A session finds its own provider in the thread list (it may not be the default backend).
  if (url.searchParams.has('session')) throw redirect(307, `/ai/coder?${rest}`);
  throw redirect(307, `${agentTabPath()}${rest ? `&${rest}` : ''}`);
};
