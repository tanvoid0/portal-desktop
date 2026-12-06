// QA-321 live run, step C: a coder agent terminal command (executeAgentCommand on a oneshot tab) while the coder tab's xterm is MOUNTED.
// A coder session needs a thread, and a thread is only created by sending a prompt (an AI call), so the real CoderSessionTerminal component is mounted
// by hand (svelte mount(), same module instances as the app) for a made-up thread id; the tab comes from coderTerminalStore.createTab and the command goes through
// executeAgentCommand, i.e. runOneshotPty writing into the mounted xterm with ref.write. Before QA-321 that xterm answered ConPTY's cursor query and typed ^[[1;1R into the interactive shell.
// No AI call, nothing is sent out.  CDP_PORT=9223 node .claude/qa/scripts/QA-321-live-coder-mounted.mjs
import { open } from './term-helpers.mjs';
const app = await open('terminal'); const { page } = app; await page.waitForTimeout(3500);
const res = await page.evaluate(async () => {
  const svelteUrl = performance.getEntriesByType('resource').map((r) => r.name).find((n) => /deps\/svelte\.js\?v=/.test(n));
  if (!svelteUrl) return { error: 'svelte module url not found' };
  const { mount, unmount } = await import(svelteUrl);
  const { coderTerminalStore } = await import('/src/lib/domains/coder/state/coderTerminalStore.svelte.ts');
  const co = await import('/src/lib/domains/coder/services/coderTerminalCoordinator.ts');
  const Comp = (await import('/src/lib/domains/coder/components/CoderSessionTerminal.svelte')).default;
  const threadId = 'qa321-thread';
  const root = 'C:\Users\tanvo';
  const tab = coderTerminalStore.createTab(threadId, { workspaceRoot: root, createdBy: 'agent', kind: 'oneshot' });
  const host = document.createElement('div');
  host.id = 'qa321-coder-host';
  host.style.cssText = 'position:fixed;left:40px;top:40px;width:900px;height:420px;z-index:99999;background:#111;border:2px solid #07a';
  document.body.appendChild(host);
  const comp = mount(Comp, { target: host, props: { threadId, tab, workspaceRoot: root, visible: true } });
  window.__qa321coder = { host, comp, unmount };
  await new Promise((r) => setTimeout(r, 5000)); // the interactive shell of the mounted coder tab starts and prints its prompt
  const rowsOf = () => [...host.querySelectorAll('.xterm-rows > div')].map((r) => r.textContent.replace(/\u00a0/g, ' ').trimEnd());
  const before = rowsOf().filter((r) => r.trim());
  const t0 = performance.now();
  const pending = co.executeAgentCommand({ threadId, callId: 'qa321-c1', command: 'echo qa321-c-hello', workspaceRoot: root, terminalId: tab.id });
  const result = await Promise.race([pending, new Promise((r) => setTimeout(() => r('__TIMEOUT__'), 25000))]);
  if (result === '__TIMEOUT__') co.abortAgentCommands(threadId);
  await new Promise((r) => setTimeout(r, 3000));
  const wref = co.getCoderTerminalRef(threadId, tab.id); wref?.write('QA321-DIRECT-WRITE\r\n'); await new Promise((r) => setTimeout(r, 600));
  const sess = co.getCoderTerminalRef(threadId, tab.id)?.getSession?.();
  const bufLines = [];
  if (sess?.terminal) { const b = sess.terminal.buffer.active; for (let i = 0; i < Math.min(b.length, 12); i++) bufLines.push(b.getLine(i)?.translateToString(true) ?? ''); }
  return { bufLines, session: !!sess, before, ref: !!co.getCoderTerminalRef(threadId, tab.id), finished: result !== '__TIMEOUT__', ms: Math.round(performance.now() - t0), result: String(result).slice(0, 300), after: rowsOf() };
});
if (res.error) { console.log('ERROR', res.error); await app.done(); process.exit(1); }
console.log('mounted coder xterm, before the agent command:', JSON.stringify(res.before.slice(0, 4)));
console.log(`executeAgentCommand: finished=${res.finished} in ${res.ms} ms, ref registered=${res.ref}, result=${JSON.stringify(res.result)}`);
console.log('mounted coder xterm, after (non-empty rows):');
res.after.map((r, i) => [i, r]).filter(([, r]) => r.trim()).slice(0, 12).forEach(([i, r]) => console.log(`  row ${i}: ${JSON.stringify(r)}`));
console.log(`xterm buffer lines 0-11 (session=${res.session}):`, JSON.stringify(res.bufLines.filter((l) => l.trim())));
const stray = res.after.filter((r) => /\^\[\[|\d+;\d+R/.test(r));
console.log('stray cursor-report text in the mounted coder xterm:', stray.length ? JSON.stringify(stray) : 'none');
console.log('shot', await app.shot('QA-321-after-coder-mounted-oneshot'));
await page.evaluate(() => { try { window.__qa321coder.unmount(window.__qa321coder.comp); } catch {} document.getElementById('qa321-coder-host')?.remove(); });
await app.done();
