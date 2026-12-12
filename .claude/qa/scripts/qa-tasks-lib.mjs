// qa-tasks-lib: read tasks of instance 2 by title (rpc :18422 only).
import { discoverDaemon } from '../../../scripts/portal-daemon.mjs';
const PORT = process.env.PORTAL_RPC_PORT ?? '18422'; if (PORT === '18420') throw new Error('refusing the release daemon');
// The secret for whatever instance holds PORT (ADR-0001 L2 / step 3: a debug
// build refuses a caller without it). Read once per process, since it changes
// every time that instance restarts — and a run that outlives a restart should
// fail loudly rather than pass with a stale header.
const secret = (await discoverDaemon({ port: PORT })).secret;
export const rpc = async (c, b = {}) => { const r = await fetch(`http://127.0.0.1:${PORT}/rpc/${c}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(secret ? { 'X-Portal-Secret': secret } : {}) }, body: JSON.stringify(b) }); const t = await r.text(); if (!r.ok) throw new Error(c + ': ' + t.slice(0, 300)); return t ? JSON.parse(t) : null; };
export const tasksByTitle = async (prefix) => (await rpc('get_tasks', {})).filter((t) => (t.title ?? '').startsWith(prefix));
export const link = (t) => `${t.resource_type ?? t.resourceType ?? null}:${t.resource_id ?? t.resourceId ?? null}`;
