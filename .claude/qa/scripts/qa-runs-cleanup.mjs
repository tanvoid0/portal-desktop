// Delete the script-execution history rows this QA run created in instance 2 (only runs in the qa-fixtures folders, plus the one failed `npm run dev` started by mistake without a working directory at 20:38).
const PORT = process.env.PORTAL_RPC_PORT ?? '18422'; if (PORT === '18420') throw new Error('no');
const post = async (c, b = {}) => { const r = await fetch(`http://127.0.0.1:${PORT}/rpc/${c}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); const t = await r.text(); if (!r.ok) throw new Error(c + ': ' + t.slice(0, 200)); return t ? JSON.parse(t) : null; };
const wd = (r) => String(r.working_directory ?? r.workingDirectory ?? '');
const runs = await post('get_recent_script_executions', { limit: 20 });
for (const r of runs) {
  const mine = /qa-fixtures/.test(wd(r)) || (r.command === 'npm run dev' && !wd(r) && r.status === 'failed' && r.triggered_by === 'qa') ;
  console.log(r.id.slice(0, 8), r.command, wd(r).split(String.fromCharCode(92)).pop(), r.status, r.triggered_by ?? r.triggeredBy ?? '', mine ? '-> delete' : '');
  if (mine) await post('delete_script_execution', { execution_id: r.id });
}
