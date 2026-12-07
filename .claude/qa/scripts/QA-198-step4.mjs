// QA-198 step 4: terminal `--resume` turns made while a Portal run is open reach the thread, in order
// and once. Spends seven one-word haiku calls; leaves one scratch session (id printed) in %TEMP%.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-198-step4.mjs
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { open } from './app.mjs';

const CLAUDE = process.env.CLAUDE_BIN ?? 'claude';
const cwd = mkdtempSync(join(tmpdir(), 'qa-198-'));
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC_BASE_URL)/.test(k)));
const args = (...a) => ['-p', ...a, '--model', 'haiku', '--output-format', 'json'];
const claude = (...a) => JSON.parse(execFileSync(CLAUDE, args(...a), { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
const say = (w) => `reply with the single word ${w}`;

const app = await open('');
const call = (c, a) => app.page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [c, a]);
const wait = (s) => app.page.waitForTimeout(s * 1000);
const turns = async (id) =>
  (await call('coder_thread_snapshot', { threadId: id })).messages
    .map((m) => ({ role: m.role, text: String(typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? m.text ?? '')) }))
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .filter((m) => m.text && m.text !== '""');
const show = (t) => t.map((m) => `${m.role[0]}:${m.text.replace(/\s+/g, ' ').slice(0, 40)}`).join(' | ');
const replied = async (id, word) => {
  for (let i = 0; i < 90; i++) {
    if ((await turns(id)).some((m) => m.role === 'assistant' && new RegExp('\\b' + word + '\\b', 'i').test(m.text))) return true;
    await wait(1);
  }
  console.log(`  no reply "${word}" within 90 s`);
  return false;
};

const id = claude(say('alpha')).session_id;
console.log('session', id, 'cwd', cwd);
await wait(45);
await call('agents_resume_session', { runId: id, text: say('beta'), commandId: crypto.randomUUID() });
await replied(id, 'beta');
await call('agents_cancel', { runId: id });
await wait(5);
claude('--resume', id, say('gamma'));
await wait(45);
console.log('after step 3:', show(await turns(id)));

// Step 4 as filed: a terminal turn, and at once a Portal one.
const delta = promisify(execFile)(CLAUDE, args('--resume', id, say('delta')), { cwd, env, encoding: 'utf8' });
delta.child.stdin.end();
await call('agents_resume_session', { runId: id, text: say('epsilon'), commandId: crypto.randomUUID() });
await Promise.all([delta, replied(id, 'epsilon')]);
// And a terminal turn after the Portal run has replied and is still open, then one more Portal turn.
claude('--resume', id, say('zeta'));
await call('agents_send_user', { runId: id, text: say('eta'), commandId: crypto.randomUUID() });
await replied(id, 'eta');
console.log('run still open:', show(await turns(id)));
await call('agents_cancel', { runId: id });
await wait(8);
console.log('after End run:', show(await turns(id)));
await wait(45); // one more sweep must not add anything
const final = await turns(id);
console.log('after a sweep:', show(final));

let bad = 0;
const at = {};
for (const w of ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta']) {
  const prompts = final.flatMap((m, i) => (m.role === 'user' && new RegExp(`\\b${w}\\b`).test(m.text) ? [i] : []));
  const replies = final.filter((m) => m.role === 'assistant' && new RegExp(`\\b${w}\\b`, 'i').test(m.text)).length;
  at[w] = prompts[0] ?? -1;
  if (prompts.length !== 1 || replies !== 1) {
    bad++;
    console.log(`  ${w}: prompt ${prompts.length}x, reply ${replies}x`);
  }
}
console.log('prompt positions', JSON.stringify(at));
if (!(at.delta < at.epsilon)) { bad++; console.log('  delta is not above epsilon'); }
console.log(bad ? `FAILED (${bad})` : 'every turn once, delta above epsilon');
console.log('SESSION', id);
await app.done();
