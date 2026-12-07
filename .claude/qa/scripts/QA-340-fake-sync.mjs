// QA-340: a local stand-in for the Online sync server, plus a decryptor for what it received.
//   node .claude/qa/scripts/QA-340-fake-sync.mjs serve <dir> [port=18999]
//   node .claude/qa/scripts/QA-340-fake-sync.mjs dump <dir>/v1.psnap <password> [needle ...]
// `dump` prints each terminal_sessions scrollback value and which needles the decrypted DB holds.
// Loopback only; stores blobs under <dir>. Any login is accepted: type fake credentials.
import { createServer } from 'node:http';
import { createDecipheriv, createHash, pbkdf2Sync } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';

const [mode, target, arg, ...needles] = process.argv.slice(2);

if (mode === 'serve') {
  mkdirSync(target, { recursive: true });
  const port = Number(arg ?? 18999);
  const versions = [];
  const send = (res, code, body, type = 'application/json') => {
    res.writeHead(code, { 'content-type': type });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  };
  createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      console.log(req.method, url.pathname);
      if (url.pathname === '/api/auth/login')
        return send(res, 200, { tokens: { access_token: 'qa-access', refresh_token: 'qa-refresh' } });
      if (url.pathname === '/api/sync/snapshot/latest')
        return versions.length ? send(res, 200, versions.at(-1)) : send(res, 404, {});
      if (url.pathname === '/api/sync/snapshot/versions') return send(res, 200, { versions });
      const dl = url.pathname.match(/^\/api\/sync\/snapshot\/(\d+)\/download$/);
      if (dl) return send(res, 200, readFileSync(join(target, `v${dl[1]}.psnap`)), 'application/octet-stream');
      if (url.pathname === '/api/sync/snapshot' && req.method === 'POST') {
        const blob = Buffer.concat(chunks);
        const version = versions.length + 1;
        writeFileSync(join(target, `v${version}.psnap`), blob);
        const record = {
          version,
          device_id: url.searchParams.get('device_id'),
          client_updated_at: url.searchParams.get('client_updated_at'),
          size: blob.length,
          content_hash: createHash('sha256').update(blob).digest('hex'),
          created_at: new Date().toISOString(),
        };
        versions.push(record);
        return send(res, 201, record);
      }
      send(res, 404, {});
    });
  }).listen(port, '127.0.0.1', () => console.log(`fake sync on http://127.0.0.1:${port}, blobs in ${target}`));
} else if (mode === 'dump') {
  const blob = readFileSync(target);
  if (blob.subarray(0, 6).toString() !== 'PSNAP1') throw new Error('not a PSNAP1 blob');
  const key = pbkdf2Sync(arg, blob.subarray(6, 22), 600_000, 32, 'sha256');
  const d = createDecipheriv('aes-256-gcm', key, blob.subarray(22, 34));
  d.setAAD(blob.subarray(0, 6));
  d.setAuthTag(blob.subarray(-16));
  const db = gunzipSync(Buffer.concat([d.update(blob.subarray(34, -16)), d.final()]));
  const out = `${target}.db`;
  writeFileSync(out, db);
  const { DatabaseSync } = await import('node:sqlite');
  const sql = new DatabaseSync(out, { readOnly: true });
  for (const r of sql.prepare('SELECT * FROM terminal_sessions').all())
    console.log('terminal_sessions', JSON.stringify({ ...r, environment_json: r.environment_json }).slice(0, 400));
  for (const t of ['terminal_command_history', 'learned_patterns', 'learning_events'])
    console.log(t, 'rows:', sql.prepare(`SELECT count(*) AS n FROM ${t}`).get().n);
  sql.close();
  for (const n of needles) console.log(`needle ${JSON.stringify(n)} anywhere in the decrypted file:`, db.includes(n));
  console.log('decrypted copy:', out);
} else {
  console.error('usage: serve <dir> [port] | dump <blob> <password> [needle ...]');
  process.exit(1);
}
