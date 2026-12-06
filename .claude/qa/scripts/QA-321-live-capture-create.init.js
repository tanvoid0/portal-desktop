// Init script (page.addInitScript) for the QA-321 live runs: records the body of every create_terminal_process IPC request
// in window.__qa321.creates (Tauri's IPC leaves the page through fetch to http://ipc.localhost/<command>). Read-only; passes the request on unchanged.
(() => {
  const log = (window.__qa321 = { creates: [] });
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
    try { url = decodeURIComponent(typeof input === 'string' ? input : input && input.url ? input.url : String(input)); } catch {}
    if (/ipc\.localhost|^ipc:/.test(url) && /create_terminal_process/.test(url)) {
      log.creates.push({ t: Math.round(performance.now()), body: bodyText(init && init.body).slice(0, 600) });
    }
    return origFetch.call(window, input, init);
  };
})();
