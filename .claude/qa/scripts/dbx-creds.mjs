// Vault DATABASE credentials for the Redis verify round, created through instance 2's own rpc.
//   CDP_PORT=9223 node .claude/qa/scripts/dbx-creds.mjs [--drop]
import { rpc, rpcTry } from './redis-fixture.mjs';
const H = { host: '127.0.0.1', port: 6379, engine: 'redis' };
export const SET = [
  ['QA redis acl user', { ...H, username: 'qadanger' }, 'qapass'],
  ['QA redis acl notx', { ...H, username: 'qanotx' }, 'qapass'],
  ['QA redis wrong password', H, 'not-the-password'],
  ['QA redis blank password', H, ''],
  ['QA redis good password', H, 'secretpw'],
  ['QA redis unreachable', { ...H, port: 27999 }, 'unused-pw'],
  ['QA redis url ssl flag', { ...H, ssl: true }, 'redis://127.0.0.1:6379'],
  ['QA redis ssl flag', { ...H, ssl: true }, 'unused-pw'],
];
export async function create(set = SET) {
  const have = new Set((await rpc('get_credentials')).map((c) => c.name));
  for (const [name, metadata, value] of set) {
    if (have.has(name)) continue;
    const r = await rpcTry('create_credential', { name, credential_type: 'database', description: 'QA fixture - safe to delete', tags: ['qa'], value, fields: {}, metadata, expires_at: null });
    if (!r.ok) console.log(`could not create "${name}": ${JSON.stringify(r.body).slice(0, 160)}`);
  }
}
export async function drop() {
  let n = 0;
  for (const c of await rpc('get_credentials')) if (c.name.startsWith('QA redis ')) { await rpc('delete_credential', { id: c.id }); n++; }
  return n;
}
if (process.argv[1] && process.argv[1].endsWith('dbx-creds.mjs')) {
  if (process.argv.includes('--drop')) console.log(`removed ${await drop()} credential(s)`);
  else { await create(); console.log((await rpc('db_list_sources')).filter((s) => s.label.startsWith('QA redis')).map((s) => `${s.id.slice(0, 10)} ${s.label} ${s.detail}`).join('\n')); }
}
