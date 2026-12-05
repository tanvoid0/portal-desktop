// qa-runs: print the recent + running script executions of instance 2 (rpc :18422).
const PORT = process.env.PORTAL_RPC_PORT ?? '18422'; if (PORT === '18420') throw new Error('no');
const post = async (c, b = {}) => (await fetch(`http://127.0.0.1:${PORT}/rpc/${c}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json();
const show = (r) => console.log(r.id.slice(0, 8), r.command, String(r.working_directory ?? r.workingDirectory ?? '').split(String.fromCharCode(92)).pop(), r.status, r.exit_code ?? '', String(r.error ?? r.stderr ?? '').slice(0, 100));
console.log('running:'); (await post('get_running_script_executions')).forEach(show);
console.log('recent:'); (await post('get_recent_script_executions', { limit: 8 })).slice(0, 8).forEach(show);
