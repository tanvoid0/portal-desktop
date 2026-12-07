// QA-198: slash commands and a run ended before its prompt, with terminal `--resume` turns alongside.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-198-slash.mjs concurrent|inrun|cut
// concurrent: `/compact` typed into the Claude Code composer while a terminal turn is written, End run.
// inrun:      Portal turn, terminal turn, then `/compact` in the same open run, End run.
// cut:        Portal turn, terminal turn, another Portal message and End run at once.
// cutfast:    same, but sent and cancelled in one tick so the prompt is never written.
// solo:       no terminal turn at all; there must be no "may be missing turns" note.
// Spends two to four one-word haiku calls (plus the compaction); leaves one scratch session in %TEMP%.
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { open } from './app.mjs';

const mode = process.argv[2] ?? 'concurrent';
const SLASH = process.env.QA_SLASH ?? '/compact'; // the slash command typed into the composer
const CLAUDE = process.env.CLAUDE_BIN ?? 'claude';
const cwd = mkdtempSync(join(tmpdir(), 'qa-198-'));
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC_BASE_URL)/.test(k)));
const args = (...a) => ['-p', ...a, '--model', 'haiku', '--output-format', 'json'];
const claude = (...a) => JSON.parse(execFileSync(CLAUDE, args(...a), { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
const say = (w) => `reply with the single word ${w}`;

const app = await open('');
const { page } = app;
const call = (c, a) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [c, a]);
const wait = (s) => page.waitForTimeout(s * 1000);
const turns = async (id) =>
  (await call('coder_thread_snapshot', { threadId: id })).messages
    .map((m) => ({ role: m.role, text: String(typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? m.text ?? '')) }))
    .filter((m) => m.text && m.text !== '""' && m.role !== 'tool');
const show = (t) => t.map((m) => `${m.role[0]}:${m.text.replace(/\s+/g, ' ').slice(0, 70)}`).join(' | ');
const replied = async (id, word) => {
  for (let i = 0; i < 90; i++) {
    if ((await turns(id)).some((m) => m.role === 'assistant' && new RegExp('\\b' + word + '\\b', 'i').test(m.text))) return;
    await wait(1);
  }
  console.log(`  no reply "${word}" within 90 s`);
};

const id = claude(say('alpha')).session_id;
console.log(mode, 'session', id);
await wait(45);
const backend = (await call('agents_get_session', { sessionId: id })).session?.backend_id ?? 'claude';
await page.goto(new URL(`/ai/coder/${process.env.QA_BACKEND ?? backend}?session=${id}`, page.url()).href);
await wait(5);
const composer = page.locator('textarea').filter({ visible: true }).last();
const send = async (text) => {
  await composer.click();
  await composer.fill(text);
  await composer.press('Control+Enter');
};
const endRun = page.getByRole('button', { name: 'End run' });
const words = mode === 'solo' ? [] : ['gamma'];

if (mode === 'concurrent') {
  const terminal = promisify(execFile)(CLAUDE, args('--resume', id, say('gamma')), { cwd, env, encoding: 'utf8' });
  terminal.child.stdin.end();
  await send(SLASH);
  await terminal;
  await wait(40);
} else {
  await send(say('beta'));
  await replied(id, 'beta');
  if (mode !== 'solo') claude('--resume', id, say('gamma'));
  if (mode === 'inrun' || mode === 'solo') {
    await send(SLASH);
    await wait(40);
  } else if (mode === 'cutfast') {
    // Send and end in one tick, so the CLI has no time to write the prompt.
    await page.evaluate(async ([runId, text]) => {
      const sent = window.__TAURI_INTERNALS__.invoke('agents_send_user', { runId, text, commandId: crypto.randomUUID() });
      await Promise.all([sent, window.__TAURI_INTERNALS__.invoke('agents_cancel', { runId })]);
    }, [id, say('zeta')]);
    await wait(3);
  } else {
    await send(say('zeta'));
  }
}
console.log('End run button shown:', await endRun.count());
if (await endRun.count()) await endRun.first().click();
else if (mode !== 'cutfast') await call('agents_cancel', { runId: id });
await wait(10);
console.log('after End run:', show(await turns(id)));
await wait(45);
const final = await turns(id);
console.log('after a sweep:', show(final));

const notes = final.filter((m) => m.text.includes('Portal:'));
const note = notes.find((m) => m.text.includes(`claude --resume ${id}`));
for (const w of words) {
  const prompts = final.filter((m) => m.role === 'user' && m.text === say(w)).length;
  const replies = final.filter((m) => m.role === 'assistant' && new RegExp(`\\b${w}\\b`, 'i').test(m.text)).length;
  console.log(`terminal ${w}: prompt ${prompts}x, reply ${replies}x; Portal note with resume command: ${!!note}`);
  console.log(prompts === 1 && replies === 1 ? 'PASS: terminal turn once' : prompts === 0 && note ? 'PASS: note instead' : 'FAIL');
}
for (const own of [SLASH, say('beta'), say('zeta'), say('alpha')]) {
  const n = final.filter((m) => m.role === 'user' && m.text.includes(own)).length;
  if (n) console.log(`  user turn "${own}": ${n}x${n > 1 ? '  <-- DUPLICATE' : ''}`);
}
if (note) console.log('note:', note.text.slice(0, 300));
if (mode === 'solo') console.log(note ? 'FALSE ALARM: note shown although no terminal was used' : 'PASS: no note');
console.log('thread on screen:', (await page.locator('main').innerText()).replace(/\n+/g, ' | ').slice(0, 700));
await app.shot(`QA-198-after-slash-${mode}`);
console.log('SESSION', id);
await app.done();
