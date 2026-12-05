// Remove the fixtures this QA run created in instance 2 (rpc :18422 only): QA projects, QA tasks, QA Doc.
const PORT = process.env.PORTAL_RPC_PORT ?? '18422'; if (PORT === '18420') throw new Error('refusing the release daemon');
const rpc = async (c, b = {}) => { const r = await fetch(`http://127.0.0.1:${PORT}/rpc/${c}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); const t = await r.text(); if (!r.ok) throw new Error(c + ': ' + t.slice(0, 200)); return t ? JSON.parse(t) : null; };
const MINE_P = /^(QA |qa-create-fixture$)/;
for (const p of (await rpc('get_all_projects', {})).filter((p) => MINE_P.test(p.name))) { await rpc('delete_project', { id: p.id }); console.log('project deleted', p.id, p.name); }
for (const t of (await rpc('get_tasks', {})).filter((t) => /^QA /.test(t.title ?? ''))) { await rpc('delete_task', { id: t.id }); console.log('task deleted', t.id, t.title); }
const docs = await rpc('get_documents', {}).catch(() => []);
for (const d of (Array.isArray(docs) ? docs : docs?.documents ?? []).filter((d) => /^QA /.test(d.title ?? ''))) { await rpc('delete_document', { id: d.id }); console.log('document deleted', d.id, d.title); }
console.log('left: projects', (await rpc('get_all_projects', {})).filter((p) => MINE_P.test(p.name)).length, 'tasks', (await rpc('get_tasks', {})).filter((t) => /^QA /.test(t.title ?? '')).length);
