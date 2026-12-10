// QA fixture for the Database Explorer MongoDB pane (QA-241 .. QA-254).
//
// Creates database `portal_qa_scratch` on the local mongod discovered as source `sdk:mongodb`,
// through Portal's OWN rpc (db_mongo_insert), so it needs nothing but a running Portal dev
// instance and a mongod on 27017. It never touches any other database.
//
//   CDP_PORT=9223 node .claude/qa/scripts/mongo-fixture.mjs
//
// The rpc port follows the dev-instance rule: 18421 + (CDP_PORT - 9222) -> instance 1 = 18421,
// instance 2 (CDP 9223) = 18422. Override with PORTAL_RPC_PORT.
// Portal cannot drop a database: remove it afterwards with mongosh
//   use portal_qa_scratch; db.dropDatabase()
// or the node driver's db.dropDatabase().
export const RPC_PORT = process.env.PORTAL_RPC_PORT ?? String(18421 + (Number(process.env.CDP_PORT ?? 9222) - 9222));
export const SRC = 'sdk:mongodb';
export const DB = 'portal_qa_scratch';

export async function rpc(cmd, body = {}) {
  const r = await fetch(`http://127.0.0.1:${RPC_PORT}/rpc/${cmd}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${cmd}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

async function total(collection) {
  const p = await rpc('db_mongo_find', { sourceId: SRC, database: DB, collection, filter: '', limit: 1, skip: 0 });
  return p.total;
}

async function seed(collection, docs) {
  if ((await total(collection)) > 0) return;
  for (const d of docs) await rpc('db_mongo_insert', { sourceId: SRC, database: DB, collection, doc: JSON.stringify(d) });
}

export async function ensureFixture() {
  const sources = await rpc('db_list_sources');
  if (!sources.some((s) => s.id === SRC)) throw new Error(`source ${SRC} not discovered - is mongod running and registered as the SDK service?`);
  await rpc('db_set_editable', { sourceId: SRC, editable: true, scope: DB }); // per database since QA-249; in-memory, resets on relaunch
  await seed('qa_docs', [
    { _id: { $oid: '507f1f77bcf86cd799439011' }, z: 1, a: { y: 2, b: 3 }, m: 'order test' },
    { _id: 'str-id', kind: 'string id' },
    { _id: { $numberLong: '7' }, kind: 'int64 id' },
    { _id: { $numberInt: '-4' }, kind: 'negative int32 id' },
    { _id: { k: { $numberLong: '5' }, n: { $numberInt: '-1' } }, kind: 'compound id' },
    { _id: { $date: '2021-05-05T05:05:05Z' }, kind: 'date id' },
    { kind: 'auto id 1' },
    { kind: 'auto id 2' },
  ]);
  await seed('qa_many', Array.from({ length: 101 }, (_, i) => ({ n: i, label: `row ${i}` })));
  await seed('qa_big', [{ _id: 'big', text: 'x'.repeat(100000), list: Array.from({ length: 800 }, (_, i) => ({ i, s: `item ${i}` })) }]);
}

/** Vault DATABASE credentials become explorer sources. Created in the DEV instance's own db copy. */
export async function ensureQaCredential(name, metadata, value) {
  const all = await rpc('get_credentials');
  if (all.some((c) => c.name === name)) return;
  await rpc('create_credential', {
    name,
    credential_type: 'database',
    description: 'QA fixture - safe to delete',
    tags: ['qa'],
    value,
    fields: {},
    metadata,
    expires_at: null,
  });
}

export async function dropQaCredentials() {
  for (const c of await rpc('get_credentials')) if (c.name.startsWith('QA mongo ')) await rpc('delete_credential', { id: c.id });
}

/**
 * Drops ONLY the fixture database (DB, hard-coded) on the local mongod, over a raw OP_MSG `dropDatabase`
 * (no driver is installed here, and Portal itself cannot drop a database). Localhost only; nothing else is touched.
 */
export async function dropFixtureDb(host = '127.0.0.1', port = 27017) {
  const { connect } = await import('node:net');
  const cstr = (s) => Buffer.concat([Buffer.from(s, 'utf8'), Buffer.from([0])]);
  const i32 = (n) => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
  const elems = Buffer.concat([
    Buffer.from([0x10]), cstr('dropDatabase'), i32(1),
    Buffer.from([0x02]), cstr('$db'), i32(Buffer.byteLength(DB) + 1), cstr(DB),
  ]);
  const doc = Buffer.concat([i32(elems.length + 5), elems, Buffer.from([0])]);
  const body = Buffer.concat([i32(0), Buffer.from([0]), doc]); // flagBits, section kind 0, command document
  const msg = Buffer.concat([i32(16 + body.length), i32(1), i32(0), i32(2013), body]);
  return new Promise((resolve, reject) => {
    const s = connect({ host, port }, () => s.write(msg));
    const chunks = [];
    s.on('data', (d) => { chunks.push(d); s.end(); });
    s.on('error', reject);
    s.on('close', () => {
      const reply = Buffer.concat(chunks);
      const at = reply.indexOf(Buffer.concat([Buffer.from([0x01]), cstr('ok')]));
      resolve(at >= 0 && reply.readDoubleLE(at + 4) === 1 ? 'ok' : `unexpected reply (${reply.length} bytes)`);
    });
  });
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  if (process.argv.includes('--drop-creds')) {
    await dropQaCredentials();
    console.log('removed vault credentials named "QA mongo *"');
  } else if (process.argv.includes('--drop-db')) {
    console.log(`dropDatabase ${DB}:`, await dropFixtureDb());
  } else {
    await ensureFixture();
    console.log(`fixture ready: ${DB}.{qa_docs,qa_many,qa_big} via rpc :${RPC_PORT}`);
  }
}
