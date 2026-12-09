import { redirect } from '@sveltejs/kit';
import { sessionPath } from '$lib/config/agents-tabs';
import type { PageLoad } from './$types';

// /ai/coder/<backend>/<session> — a stable external link to one thread on /ai/coder.
export const load: PageLoad = ({ params }) => {
  throw redirect(307, sessionPath(params.backend, params.session));
};
