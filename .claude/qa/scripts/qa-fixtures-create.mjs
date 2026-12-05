// Create the throwaway "QA ..." projects in instance 2 (rpc :18422 only). Prints ids.
const FX = 'C:/Users/tanvo/AppData/Local/Temp/claude/s/620047378673/scratchpad/qa-fixtures/'.replaceAll('/', String.fromCharCode(92));
const PORT = process.env.PORTAL_RPC_PORT ?? '18422';
if (PORT === '18420') throw new Error('refusing to touch the release daemon');
async function rpc(cmd, body = {}) {
  const r = await fetch(`http://127.0.0.1:${PORT}/rpc/${cmd}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const t = await r.text(); if (!r.ok) throw new Error(cmd + ': ' + t.slice(0, 300)); return t ? JSON.parse(t) : null;
}
const want = [
  ['QA Dup A', 'qa-dup'], ['QA Dup B', 'qa-dup'],
  ['QA Run A', 'qa-run-a'], ['QA Run B', 'qa-run-b'],
  ['QA Delete One', 'qa-del-1'], ['QA Delete Two', 'qa-del-2'],
];
for (const [name, dir] of want) {
  const p = await rpc('create_project', { name, description: 'QA fixture - safe to delete', path: FX + dir, start_command: dir.startsWith('qa-run') ? 'npm run dev' : null });
  console.log(name, p.id, p.path);
}
