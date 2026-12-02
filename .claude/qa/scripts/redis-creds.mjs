// QA fixture for the Database Explorer Redis pane: vault DATABASE credentials named "QA redis ...".
// Created through the DEV instance's own rpc (create_credential), never the installed release.
//
//   CDP_PORT=9223 node .claude/qa/scripts/redis-creds.mjs            # create the set below
//   CDP_PORT=9223 node .claude/qa/scripts/redis-creds.mjs --drop     # delete every "QA redis *" credential
//
// Each entry: [name, metadata, secret]. The secret is what the vault stores (a password, or a whole redis:// URL).
import { rpc, rpcTry } from './redis-fixture.mjs';

export const CREDS = [
  ['QA redis url db2', { host: '127.0.0.1', port: 6379, engine: 'redis' }, 'redis://127.0.0.1:6379/2'],
  ['QA redis UPPER url', { host: '127.0.0.1', port: 6379, engine: 'redis' }, 'REDIS://127.0.0.1:6379'],
  ['QA redis Mixed rediss', { host: '127.0.0.1', port: 6379, engine: 'redis' }, 'Rediss://127.0.0.1:6379'],
  ['QA redis ssl flag', { host: '127.0.0.1', port: 6379, engine: 'redis', ssl: true }, 'unused-pw'],
  ['QA redis unreachable', { host: '127.0.0.1', port: 27999, engine: 'redis' }, 'unused-pw'],
  ['QA redis wrong password', { host: '127.0.0.1', port: 6379, engine: 'redis' }, 'not-the-password'],
  ['QA redis acl user', { host: '127.0.0.1', port: 6379, engine: 'redis', username: 'qadanger' }, 'qapass'],
  ['QA redis url userpass', { host: '127.0.0.1', port: 6379, engine: 'redis' }, 'redis://qadanger:qapass@127.0.0.1:6379/3'],
];

export async function ensureCreds(list = CREDS) {
  const have = new Set((await rpc('get_credentials')).map((c) => c.name));
  for (const [name, metadata, value] of list) {
    if (have.has(name)) continue;
    await rpc('create_credential', {
      name, credential_type: 'database', description: 'QA fixture - safe to delete', tags: ['qa'],
      value, fields: {}, metadata, expires_at: null,
    });
  }
}

export async function dropCreds() {
  let n = 0;
  for (const c of await rpc('get_credentials')) {
    if (c.name.startsWith('QA redis ')) { await rpc('delete_credential', { id: c.id }); n++; }
  }
  return n;
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  if (process.argv.includes('--drop')) console.log(`removed ${await dropCreds()} credential(s) named "QA redis *"`);
  else {
    await ensureCreds();
    const src = await rpc('db_list_sources');
    console.log(src.filter((s) => s.label.startsWith('QA redis')).map((s) => `${s.id.slice(0, 8)} ${s.label} ${s.detail}`).join('\n'));
  }
}
