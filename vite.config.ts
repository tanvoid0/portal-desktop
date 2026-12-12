import { defineConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import Icons from 'unplugin-icons/vite';
import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { connect } from 'net';
import type { IncomingMessage, ServerResponse } from 'http';

const __dirname = dirname(fileURLToPath(import.meta.url));

const host = process.env.TAURI_DEV_HOST;
const isProduction = process.env.NODE_ENV === 'production';
// A second dev instance (scripts/dev-instance.mjs) needs its own ports so it does
// not collide with, or kill-port, the first. Unset means instance 1: 1420 as before.
const devPort = Number(process.env.PORTAL_DEV_PORT ?? 1420);

// A browser on this dev server gets the desktop UI backed by the dev app's daemon
// (see src/lib/domains/mobile/browserShim.ts). The daemon decides what a page may do
// from its headers, which pass through here, but it only ever sees this server as the
// peer: so other devices on the network are refused here.
const LOOPBACK = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];
const daemonPort = Number(process.env.PORTAL_DAEMON_PORT ?? 18421);
// What proves a caller to the backend (src-tauri/src/daemon/instance.rs). The dev
// launcher picks it and passes it to both sides; this server adds it to its own
// page's calls, which is why the page never holds it and a page on any other
// port has nothing to send.
const daemonSecret = process.env.PORTAL_DAEMON_SECRET ?? '';
const portAnswers = () =>
  new Promise<boolean>((answer) => {
    const probe = connect(daemonPort, '127.0.0.1');
    probe.once('connect', () => {
      probe.destroy();
      answer(true);
    });
    probe.once('error', () => answer(false));
  });

// Whether the last check found Portal, as opposed to nothing or something else.
// Read by `addSecret`: the secret goes to this instance or to nobody.
let backendIsPortal = false;

/** Whether Portal's dev backend is what is listening on `daemonPort`.
 *
 * Not just "is the port open": the dev app comes and goes, and when it is down
 * another program can take 18421 — a notebook, a test server, another app's
 * API. Forwarding to that would be bad enough; adding this instance's secret to
 * the request would hand a stranger the keys to the terminal and the vault. So
 * `/health` has to name Portal (`daemon::health`) before anything is sent.
 *
 * The answer is cached for a second: this runs per request, and the page makes
 * many. */
let checked = { at: 0, ours: false };
const daemonIsOurs = async (): Promise<boolean> => {
  if (Date.now() - checked.at < 1000) return checked.ours;
  let ours = false;
  if (await portAnswers()) {
    try {
      const res = await fetch(`http://127.0.0.1:${daemonPort}/health`, {
        signal: AbortSignal.timeout(1500),
      });
      const body = res.ok ? await res.json() : null;
      ours = body?.name === 'portal-desktop';
    } catch {
      // Answered the socket but not /health, or not with JSON: not Portal.
      ours = false;
    }
  }
  checked = { at: Date.now(), ours };
  backendIsPortal = ours;
  return ours;
};

/** Whether this request came from a page this server served. `Sec-Fetch-Site`
 * is set by the browser and cannot be changed by a page; a WebSocket carries no
 * such header, so its `Origin` must name this server instead. A native caller
 * (curl, a script) has neither and is refused here — it should talk to the
 * backend directly, with the secret it read from `daemon.json`. */
const isOwnPage = (req: IncomingMessage): boolean => {
  const site = req.headers['sec-fetch-site'];
  if (site === 'same-origin') return true;
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
};

const toDevDaemon = {
  target: `http://127.0.0.1:${daemonPort}`,
  ws: true,
  // The dev app comes and goes (it restarts on every Rust change). A call made while it is
  // down is answered here, marked, rather than left to the proxy's blank 502: the page then
  // knows it never reached the app, so holding it until the app is back is safe.
  configure: (proxy: { on: (event: string, fn: (...args: never[]) => void) => void }) => {
    // Set here rather than in the page: a header the page could set is a header
    // another page on this machine could read out of it.
    const addSecret = (proxyReq: { setHeader: (name: string, value: string) => void }) => {
      // Only to Portal, never to whatever else may be on the port now.
      if (daemonSecret && backendIsPortal) proxyReq.setHeader('X-Portal-Secret', daemonSecret);
    };
    proxy.on('proxyReq', ((proxyReq: Parameters<typeof addSecret>[0]) =>
      addSecret(proxyReq)) as never);
    proxy.on('proxyReqWs', ((proxyReq: Parameters<typeof addSecret>[0]) =>
      addSecret(proxyReq)) as never);
  },
  bypass: async (req: IncomingMessage, res?: ServerResponse) => {
    if (!LOOPBACK.includes(req.socket.remoteAddress ?? '')) return false;
    // Only this server's own page. A browser sets these and a page cannot
    // change them, so another page on this machine — which would otherwise be
    // handed the secret by the lines above — gets a 404 from here instead.
    if (!isOwnPage(req)) return false;
    const ours = await daemonIsOurs();
    if (ours) return undefined;
    // A WebSocket upgrade has no `res` to answer with; 404 rather than forward it.
    if (!res) return false;
    res.writeHead(503, { 'Content-Type': 'application/json', 'X-Portal-Daemon': 'down' });
    res.end(JSON.stringify({ error: "Portal's dev app isn't running (pnpm tauri:dev)" }));
    return req.url;
  },
};

/**
 * devicon's @font-face lists eot/ttf/woff/svg. Vite emits an asset for every
 * `url()` it sees, so importing it ships ~9.5 MB of font formats that a Tauri
 * WebView (always Chromium/WebKit) will never request. Rewrite the block to
 * woff only — the relative url stays so the file is still hashed and emitted.
 */
function deviconWoffOnly() {
  return {
    name: 'devicon-woff-only',
    enforce: 'pre' as const,
    transform(code: string, id: string) {
      if (!id.endsWith('.css') || !id.includes('devicon')) return null;
      if (!/@font-face/.test(code)) return null;
      return code.replace(
        /@font-face\s*\{[^}]*\}/,
        `@font-face{font-family:"devicon";src:url("fonts/devicon.woff") format("woff");font-weight:normal;font-style:normal;font-display:block}`
      );
    },
  };
}

export default defineConfig({
  plugins: [
    deviconWoffOnly(),
    tailwindcss(),
    Icons({ compiler: 'svelte' }),
    sveltekit({
      preprocess: vitePreprocess(),
      // `build:client` points this at its own output dir so it never
      // collides with the desktop build's `build/` (both tauri.conf.json's
      // `frontendDist` would otherwise resolve to the same folder).
      adapter: adapter({
        fallback: 'index.html',
        pages: process.env.VITE_BUILD_OUT_DIR,
        assets: process.env.VITE_BUILD_OUT_DIR,
      }),
    }),
  ],

  resolve: {
    alias: {
      $lib: resolve(__dirname, 'src/lib'),
    },
  },

  // Vite options tailored for Tauri development
  clearScreen: false,
  build: {
    sourcemap: !isProduction,
    minify: isProduction ? 'esbuild' : false,
  },
  server: {
    port: devPort,
    strictPort: true,
    // Allow network access for QR code sharing feature
    // Set TAURI_DEV_HOST environment variable to your local IP for network access
    // Example: TAURI_DEV_HOST=192.168.1.100 pnpm dev
    // Or set to '0.0.0.0' to allow access from any network interface
    host: host || '0.0.0.0',
    proxy: {
      '^/(health$|whoami$|rpc/|pair/request$|events(\\?|$)|control(\\?|$))': toDevDaemon,
    },
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: devPort + 1,
        }
      : undefined,
    watch: {
      // Tell Vite to ignore watching `src-tauri`
      ignored: ['**/src-tauri/**'],
    },
  },
  test: {
    expect: { requireAssertions: true },
    projects: [
      {
        extends: './vite.config.ts',
        test: {
          name: 'client',
          // environment removed (Vitest v4 uses browser.enabled)
          browser: {
            enabled: true,
            provider: playwright(),
            instances: [{ browser: 'chromium' }],
          },
          include: ['src/**/*.svelte.{test,spec}.{js,ts}'],
          exclude: ['src/lib/server/**'],
          setupFiles: ['./vitest-setup-client.ts'],
        },
      },
      {
        extends: './vite.config.ts',
        test: {
          name: 'server',
          environment: 'node',
          include: [
            'src/**/*.{test,spec}.{js,ts}',
            'eslint-rules/*.{test,spec}.mjs',
            'scripts/*.test.mjs',
          ],
          exclude: ['src/**/*.svelte.{test,spec}.{js,ts}'],
        },
      },
    ],
  },
});
