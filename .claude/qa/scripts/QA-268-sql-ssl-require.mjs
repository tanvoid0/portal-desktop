// QA-268: Postgres with TLS off + two vault credentials (ssl on / ssl off). Expect "Could not connect ... over TLS" for ssl on.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-268-sql-ssl-require.mjs   (throwaway postgres on 127.0.0.1:55432; credentials are tagged qa, delete after)
import { rpc, rpcTry } from './redis-fixture.mjs';
const H = { host: '127.0.0.1', port: 55432, engine: 'postgres', username: 'postgres', database: 'postgres' };
for (const [name, meta] of [['QA pg ssl on', { ...H, ssl: true }], ['QA pg ssl off', H]]) {
  const r = await rpcTry('create_credential', { name, credential_type: 'database', description: 'QA fixture - safe to delete', tags: ['qa'], value: 'qapw', fields: {}, metadata: meta, expires_at: null });
  console.log(name, r.ok, r.ok ? '' : JSON.stringify(r.body).slice(0,200));
}
const srcs = (await rpc('db_list_sources')).filter(s=>s.label.startsWith('QA pg'));
console.log(JSON.stringify(srcs.map(s=>[s.id.slice(0,12),s.label,s.detail])));
for (const s of srcs) {
  const r = await rpcTry('db_list_tables', { sourceId: s.id });
  console.log(s.label, '->', r.ok, JSON.stringify(r.body).slice(0, 300));
  const q = await rpcTry('db_run_query', { sourceId: s.id, sql: 'select 1' });
  console.log(s.label, 'query ->', q.ok, JSON.stringify(q.body).slice(0, 300));
}
