// qa-tasks-lib: read tasks of instance 2 by title (rpc :18422 only).
const PORT = process.env.PORTAL_RPC_PORT ?? '18422'; if (PORT === '18420') throw new Error('refusing the release daemon');
export const rpc = async (c, b = {}) => { const r = await fetch(`http://127.0.0.1:${PORT}/rpc/${c}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); const t = await r.text(); if (!r.ok) throw new Error(c + ': ' + t.slice(0, 300)); return t ? JSON.parse(t) : null; };
export const tasksByTitle = async (prefix) => (await rpc('get_tasks', {})).filter((t) => (t.title ?? '').startsWith(prefix));
export const link = (t) => `${t.resource_type ?? t.resourceType ?? null}:${t.resource_id ?? t.resourceId ?? null}`;
