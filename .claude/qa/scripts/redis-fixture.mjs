// Shared helpers for the Redis QA scripts (QA-255 ...). Talks to Portal's OWN rpc (dev instance 2 = :18422)
// and to the throwaway container `portal-qa-redis` (127.0.0.1:6379) through docker exec.
import { execFileSync } from 'node:child_process';
export const RPC_PORT = process.env.PORTAL_RPC_PORT ?? String(18421 + (Number(process.env.CDP_PORT ?? 9222) - 9222));
export const SRC = process.env.REDIS_SRC ?? 'docker:c634eda2a863';

export async function rpc(cmd, body = {}) {
  const r = await fetch(`http://127.0.0.1:${RPC_PORT}/rpc/${cmd}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${cmd}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}
/** Like rpc but returns {ok, body} instead of throwing. */
export async function rpcTry(cmd, body = {}) {
  const r = await fetch(`http://127.0.0.1:${RPC_PORT}/rpc/${cmd}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const text = await r.text();
  let parsed = text; try { parsed = JSON.parse(text); } catch {}
  return { ok: r.ok, status: r.status, body: parsed };
}
/** redis-cli inside the QA container. Only ever used against portal-qa-redis. */
export function cli(...args) {
  return execFileSync('docker', ['exec', 'portal-qa-redis', 'redis-cli', ...args], { encoding: 'utf8' }).replace(/\r?\n$/, '');
}
export function cliIn(input, ...args) {
  return execFileSync('docker', ['exec', '-i', 'portal-qa-redis', 'redis-cli', ...args], { input, encoding: 'utf8' }).replace(/\r?\n$/, '');
}

/** Binary-safe: send commands (arrays of string|Buffer) to logical db `n` of the QA container via redis-cli --pipe. */
export function pipe(n, commands) {
  const parts = [];
  for (const c of commands) {
    parts.push(Buffer.from(`*${c.length}\r\n`));
    for (const a of c) {
      const b = Buffer.isBuffer(a) ? a : Buffer.from(String(a), 'utf8');
      parts.push(Buffer.from(`$${b.length}\r\n`), b, Buffer.from('\r\n'));
    }
  }
  const out = execFileSync('docker', ['exec', '-i', 'portal-qa-redis', 'redis-cli', '-n', String(n), '--pipe'], {
    input: Buffer.concat(parts), encoding: 'utf8', maxBuffer: 1 << 28,
  });
  const m = out.match(/errors: (\d+), replies: (\d+)/);
  return m ? `errors=${m[1]} replies=${m[2]}` : out;
}
