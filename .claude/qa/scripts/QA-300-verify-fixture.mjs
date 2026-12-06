// QA-300 verify: create / delete the throwaway fixture project on instance 2 (rpc :18422 only; refuses the release daemon).
//   node QA-300-verify-fixture.mjs create <dir>      -> prints the id
//   node QA-300-verify-fixture.mjs delete <id>       -> deletes exactly that id
const PORT = process.env.PORTAL_RPC_PORT ?? '18422';
if (PORT === '18420') throw new Error('refusing to touch the release daemon');
async function rpc(cmd, body = {}) {
  const r = await fetch(`http://127.0.0.1:${PORT}/rpc/${cmd}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const t = await r.text(); if (!r.ok) throw new Error(cmd + ': ' + t.slice(0, 300)); return t ? JSON.parse(t) : null;
}
const [op, arg] = process.argv.slice(2);
if (op === 'create') {
  const p = await rpc('create_project', { name: 'QA 300 fixture', description: 'QA fixture - safe to delete', path: arg, start_command: 'node qa300.js' });
  console.log('created', p.id, p.name, p.path);
} else if (op === 'delete') {
  const id = Number(arg);
  const p = (await rpc('get_all_projects')).find((x) => x.id === id);
  if (!p || p.name !== 'QA 300 fixture') throw new Error(`id ${id} is not the QA 300 fixture (${p?.name})`);
  console.log('delete', id, JSON.stringify(await rpc('delete_project', { id })));
}
