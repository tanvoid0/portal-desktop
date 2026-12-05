// Scratch: wrap the Tauri invoke bridge in the page so chosen commands fail or are delayed (rules in localStorage 'qa_rules'). Instance 2 only.
export const PATCH = () => {
  const apply = () => {
    const I = window.__TAURI_INTERNALS__;
    if (!I) return false;
    if (I.__qaPatched) return true;
    const orig = I.invoke; I.__qaPatched = true;
    I.invoke = async function (cmd, args, opts) {
      let r; try { r = JSON.parse(localStorage.getItem('qa_rules') || '{}')[cmd]; } catch {}
      if (/command_history/.test(cmd)) { (window.__qaCalls ||= []).push([Date.now(), cmd, r ? 'RULE' : '']); }
      if (r?.delay) await new Promise((res) => setTimeout(res, r.delay));
      if (r?.fail) throw r.fail;
      return orig.call(this, cmd, args, opts);
    };
    return true;
  };
  if (!apply()) { const t = setInterval(() => apply() && clearInterval(t), 1); }
};
export const TOAST_WATCH = (snippet) => {
  window.__toasts = { appear: 0, max: 0, log: [] };
  let prev = 0;
  setInterval(() => {
    const n = document.body.innerText.split(snippet).length - 1;
    if (n > prev) { window.__toasts.appear += n - prev; window.__toasts.log.push([Date.now(), n]); }
    window.__toasts.max = Math.max(window.__toasts.max, n);
    prev = n;
  }, 100);
};
