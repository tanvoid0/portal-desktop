// QA-321 live run, steps E (and D): drive XtermSession the way EmbeddedTerminal does (mode oneshot) in a host div over the app, in a NON-empty xterm.
// Records the create_terminal_process request body (cursor_row/cursor_col) through QA-321-live-capture-create.init.js, reads the xterm rows and shoots them.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-321-live-oneshot-in-xterm.mjs <shell: powershell.exe|bash> <label> <command> [waitMs=6000]
import { readFileSync } from 'node:fs';
import { open } from './term-helpers.mjs';
const [shell = 'powershell.exe', label = 'x', command = 'echo qa321-e', waitMs = '6000'] = process.argv.slice(2);
const app = await open('terminal'); const { page } = app;
await page.addInitScript(readFileSync(new URL('./QA-321-live-capture-create.init.js', import.meta.url), 'utf8'));
await page.reload(); await page.waitForLoadState('load'); await page.waitForTimeout(3500);
const res = await page.evaluate(async ({ shell, command, waitMs }) => {
  const { XtermSession } = await import('/src/lib/domains/terminal/composables/useXtermSession.ts');
  const { defaultTerminalConfig } = await import('/src/lib/domains/terminal/config/defaultTerminalConfig.ts');
  const host = document.createElement('div');
  host.id = 'qa321-host';
  host.style.cssText = 'position:fixed;left:40px;top:40px;width:900px;height:420px;z-index:99999;background:#000;border:2px solid #0a0';
  document.body.appendChild(host);
  let exit = 'not-finished';
  const session = window.__qa321.session = new XtermSession({ tabId: 'qa321-oneshot-' + Date.now(), settings: { ...defaultTerminalConfig, defaultShell: shell, fontSize: 13 }, mode: 'oneshot', oneshotCommand: command, onComplete: (c) => { exit = 'exit ' + c; } });
  const t0 = performance.now();
  await session.mount(host);
  const deadline = Date.now() + Number(waitMs);
  while (Date.now() < deadline && exit === 'not-finished') await new Promise((r) => setTimeout(r, 200));
  await new Promise((r) => setTimeout(r, 800));
  const rows = [...host.querySelectorAll('.xterm-rows > div')].map((r) => r.textContent.replace(/\u00a0/g, ' ').trimEnd());
  return { exit, ms: Math.round(performance.now() - t0), rows, creates: window.__qa321.creates, pid: session.currentProcess?.id ?? null };
}, { shell, command, waitMs });
console.log(`[${label}] shell=${shell} command=${JSON.stringify(command)} -> ${res.exit} after ${res.ms} ms`);
console.log('create_terminal_process bodies:', res.creates.map((c) => c.body).join(' || '));
res.rows.slice(0, 10).forEach((r, i) => console.log(`  row ${i + 1}: ${JSON.stringify(r)}`));
console.log('stray cursor-report text:', res.rows.some((r) => /\^\[\[|\d+;\d+R/.test(r)) ? 'YES' : 'none');
console.log('shot', await app.shot(`QA-321-after-oneshot-${label}`));
await page.evaluate(async () => { try { await window.__qa321.session?.destroy(); } catch {} document.getElementById('qa321-host')?.remove(); });
await app.done();
