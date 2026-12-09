import { redirect } from '@sveltejs/kit';
import { agentTabPath } from '$lib/config/agents-tabs';
import type { PageLoad } from './$types';

// /ai/coder/<backend> — the old engine tab; every provider now lives on /ai/coder.
// (`portal` and `overview` are static routes next to this one and win over it.)
export const load: PageLoad = ({ params, url }) => {
  const rest = url.search.replace(/^\?/, '');
  throw redirect(307, `${agentTabPath(params.backend)}${rest ? `&${rest}` : ''}`);
};
