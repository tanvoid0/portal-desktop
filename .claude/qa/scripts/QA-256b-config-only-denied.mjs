// QA-256 extra: only CONFIG denied (INFO works) -> real counts, db0 plus every non-empty db, no unknown-counts note needed.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-256b-config-only-denied.mjs
import { pass, rpc, rpcTry, cli } from './dbx-verify.mjs';
import { create } from './dbx-creds.mjs';
await create([['QA redis acl nocfg', { host: '127.0.0.1', port: 6379, engine: 'redis', username: 'qanocfg' }, 'qapass']]);
const s = (await rpc('db_list_sources')).find((x) => x.label.startsWith('QA redis acl nocfg'));
const r = await rpcTry('db_redis_list_databases', { sourceId: s.id });
console.log(JSON.stringify(r.body));
const dbs = r.body;
const ok = r.ok && dbs[0].index === 0 && dbs[0].keys === 1514 && dbs.some((d) => d.index === 1 && d.keys === 1) && dbs.every((d) => d.keys !== null);
console.log(pass(ok, 'CONFIG denied, INFO allowed: db0 1514 + non-empty dbs with real counts (no nulls)'));
