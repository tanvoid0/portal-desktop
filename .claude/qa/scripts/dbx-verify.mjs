// Shared helpers for the Database Explorer re-test scripts (QA-241 / 244 / 255 / 256 verify round, 2026-12-03).
// Dev instance 2 only: CDP :9223, rpc :18422. The throwaway Redis is the container `portal-qa-redis` (6379).
import { execFileSync } from 'node:child_process';
import { rpc, rpcTry, cli, cliIn, pipe } from './redis-fixture.mjs';
export { rpc, rpcTry, cli, cliIn, pipe };

export const pass = (ok, what, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${detail ? '  -- ' + detail : ''}`);
  return ok;
};

/** Source id of the Docker-discovered QA Redis (the container id changes when it is recreated). */
export async function qaRedisSource() {
  const s = (await rpc('db_list_sources')).find((x) => x.label.includes('portal-qa-redis'));
  if (!s) throw new Error('portal-qa-redis source not discovered');
  return s.id;
}

export async function sourceBy(labelPart) {
  return (await rpc('db_list_sources')).find((x) => x.label.includes(labelPart));
}

/** redis-cli in the QA container with extra leading args (auth). */
export function cliAuth(pw, ...args) {
  return execFileSync('docker', ['exec', 'portal-qa-redis', 'redis-cli', '-a', pw, '--no-auth-warning', ...args], { encoding: 'utf8' }).replace(/\r?\n$/, '');
}

/** Binary-safe read of the dev instance's app log, last `n` bytes. */
import { readFileSync, existsSync } from 'node:fs';
export const LOG = `${process.env.APPDATA}\\com.tanvoid0.portal-desktop.dev.instance-2\\instance-2\\logs\\portal.jsonl`;
export function logLines(filterRe, sinceBytes = 0) {
  if (!existsSync(LOG)) return [];
  const buf = readFileSync(LOG);
  return buf.subarray(sinceBytes).toString('utf8').split('\n').filter((l) => l && (!filterRe || filterRe.test(l)));
}
export const logSize = () => (existsSync(LOG) ? readFileSync(LOG).length : 0);

/** In-process MONITOR client on the QA Redis. Lines from `docker exec redis-cli` (127.0.0.1) are dropped, so what is left is the app. */
import net from 'node:net';
export function startMonitor(port = 6379) {
  let buf = '';
  const s = net.connect(port, '127.0.0.1', () => s.write('MONITOR\r\n'));
  s.on('data', (d) => (buf += d.toString('utf8')));
  s.on('error', (e) => console.error('monitor error', e.message));
  return {
    mark: () => buf.length,
    /** commands executed since `m`, app connections only, as `db: CMD args` */
    since(m) {
      return buf.slice(m).split('\r\n').filter((l) => l.startsWith('+') && /\[\d+ /.test(l) && !/\[\d+ 127\.0\.0\.1:/.test(l))
        .map((l) => l.replace(/^\+[\d.]+ \[(\d+) [^\]]+\] /, 'db$1 '));
    },
    stop: () => s.destroy(),
  };
}
