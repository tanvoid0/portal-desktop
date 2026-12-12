/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow importing @tauri-apps/* outside the transport and $lib/host, so the UI has one backend client',
    },
    messages: {
      tauriImport:
        "Don't import '{{source}}' here. The UI talks to the backend through $lib/backend: `invoke` and `listen` from '$lib/backend', native features (dialogs, notifications, the window, the updater, the opener) from '$lib/host'. Only src/lib/backend/ipc.ts and src/lib/host/tauri.ts may import @tauri-apps/* — that is what lets the browser transport replace Tauri IPC in one file, and keeps a Tauri update from reaching 100 of them. See docs/architecture/adr-0001-browser-support.md.",
    },
    schema: [],
  },
  create(context) {
    const filename = context.filename.replace(/\\/g, '/');

    if (!/\.(svelte|ts|js)$/.test(filename)) {
      return {};
    }

    const source = context.sourceCode.getText();

    return {
      Program() {
        // Static `from '@tauri-apps/...'` and dynamic `import('@tauri-apps/...')`,
        // scanned as text so a .svelte file reads the same as a .ts one — the
        // same approach `portal/no-derived-closure` takes.
        const pattern = /(?:from|import\s*\()\s*['"](@tauri-apps\/[^'"]*)['"]/g;
        let match;

        while ((match = pattern.exec(source)) !== null) {
          const index = match.index;
          const line = source.slice(0, index).split('\n').length;
          const column = index - source.lastIndexOf('\n', index);

          context.report({
            loc: { line, column: Math.max(1, column) },
            messageId: 'tauriImport',
            data: { source: match[1] },
          });
        }
      },
    };
  },
};

export default rule;
