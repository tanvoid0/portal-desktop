// Delete the "QA pg ..." vault credentials in instance 2 (rpc :18422 only).
const PORT = process.env.PORTAL_RPC_PORT ?? '18422';
if (PORT === '18420') throw new Error('refusing to touch the release daemon');
const post = async (c, b = {}) => { const r = await fetch(`http://127.0.0.1:${PORT}/rpc/${c}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); const t = await r.text(); if (!r.ok) throw new Error(c + ': ' + t.slice(0, 200)); return t ? JSON.parse(t) : null; };
const all = await post('get_credentials', {});
const mine = (Array.isArray(all) ? all : all.credentials ?? []).filter((c) => /^QA pg /.test(c.name));
for (const c of mine) { await post('delete_credential', { id: c.id }); console.log('deleted', c.name); }
console.log('left:', ((await post('get_credentials', {})) ?? []).filter((c) => /^QA /.test(c.name)).length);
