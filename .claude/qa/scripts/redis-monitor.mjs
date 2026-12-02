// QA helper: tails MONITOR on the throwaway QA Redis (127.0.0.1:6379) into a file.
//   node .claude/qa/scripts/redis-monitor.mjs <out-file>      (stop it with Ctrl-C / kill the pid you started)
// Raw TCP (no docker exec) so killing this process really closes the MONITOR client.
import net from 'node:net';
import { createWriteStream } from 'node:fs';
const out = createWriteStream(process.argv[2] ?? 'redis-monitor.log', { flags: 'a' });
const s = net.connect(Number(process.env.REDIS_PORT ?? 6379), process.env.REDIS_HOST ?? '127.0.0.1', () => s.write('MONITOR\r\n'));
s.on('data', (d) => out.write(d));
s.on('error', (e) => console.error('monitor error', e.message));
