// Init script for QA-309-live-restored-rate.mjs (Playwright page.addInitScript): holds back the registration of the
// `terminal-output` event listener by __DELAY__ ms, the widened race from the QA-309 "How to verify live".
// window.__TAURI_INTERNALS__ and its `invoke` are non-writable and non-configurable on the live app (checked), so the
// wrapper suggested in the issue cannot be installed. Tauri's IPC leaves the page through fetch (http://ipc.localhost/<command>),
// so the `plugin:event|listen` request for `terminal-output` is delayed there: Rust learns about the listener late, exactly as
// a slow registration would. Nothing is left in the product. window.__qa309.events records what was delayed, for the log.
(() => {
  const DELAY = __DELAY__;
  const log = (window.__qa309 = { events: [], delay: DELAY, wrapped: false, ipc: [] });
  const note = (what) => log.events.push({ t: Math.round(performance.now()), what });
  const origFetch = window.fetch;
  const bodyText = (b) => {
    try {
      if (typeof b === 'string') return b;
      if (b instanceof ArrayBuffer) return new TextDecoder().decode(b);
      if (ArrayBuffer.isView(b)) return new TextDecoder().decode(b);
    } catch {}
    return '';
  };
  window.fetch = function (input, init) {
    let url = '';
    try {
      url = decodeURIComponent(typeof input === 'string' ? input : input && input.url ? input.url : String(input));
    } catch {}
    if (/ipc\.localhost|^ipc:/.test(url)) {
      const body = bodyText(init && init.body);
      if (log.ipc.length < 12 && !log.ipc.includes(url)) log.ipc.push(url);
      if (/plugin:event\|listen/.test(url) && body.includes('terminal-output')) {
        note('listen:requested');
        const go = () =>
          origFetch.call(window, input, init).then((r) => {
            note('listen:registered');
            return r;
          });
        return DELAY > 0 ? new Promise((res) => setTimeout(res, DELAY)).then(go) : go();
      }
      if (/create_terminal_process/.test(url)) {
        note('create:called');
        return origFetch.call(window, input, init).then((r) => {
          note('create:returned');
          return r;
        });
      }
    }
    return origFetch.call(window, input, init);
  };
  log.wrapped = window.fetch !== origFetch;
})();
