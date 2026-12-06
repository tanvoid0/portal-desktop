// QA-325 verify: create / delete the throwaway task fixtures on instance 2 (rpc :18422 only; refuses the release daemon).
//   node QA-325-verify-fixture.mjs create        -> prints ids (parent, child)
//   node QA-325-verify-fixture.mjs delete <id>   -> deletes exactly that id, and only if its title starts with "QA 325 "
const PORT = process.env.PORTAL_RPC_PORT ?? '18422';
if (PORT === '18420') throw new Error('refusing to touch the release daemon');
async function rpc(cmd, body = {}) {
  const r = await fetch(`http://127.0.0.1:${PORT}/rpc/${cmd}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const t = await r.text(); if (!r.ok) throw new Error(cmd + ': ' + t.slice(0, 300)); return t ? JSON.parse(t) : null;
}
const base = { description: null, priority: 'medium', type_: null, resource_id: null, resource_type: null, due_date: null, estimated_time: null, actual_time: null, tags: null, assignee: null, recurring_pattern: null, recurring_interval: null, recurring_end_date: null, recurring_last_generated: null, blocked_by: null, blocks: null };
const [op, arg] = process.argv.slice(2);
if (op === 'create') {
  const parent = await rpc('create_task', { command: { ...base, title: 'QA 325 parent task', status: 'pending', parent_id: null } });
  const child = await rpc('create_task', { command: { ...base, title: 'QA 325 child subtask', status: 'pending', parent_id: parent.id } });
  console.log('created parent', parent.id, 'child', child.id);
} else if (op === 'delete') {
  const id = Number(arg);
  const t = (await rpc('get_tasks', { filters: null })).find((x) => x.id === id);
  if (!t || !String(t.title).startsWith('QA 325 ')) throw new Error(`id ${id} is not a QA 325 fixture (${t?.title})`);
  console.log('delete', id, t.title, JSON.stringify(await rpc('delete_task', { id })));
}
