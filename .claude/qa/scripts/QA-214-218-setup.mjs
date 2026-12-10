// Fixture for the Run details cluster (QA-214..218, 332, 333): two throw-away projects whose
// scripts print to stdout AND stderr in a known interleaved order and then fail.
//   (from D:\projects\portal-desktop)  CDP_PORT=9223 node .claude/qa/scripts/QA-214-218-setup.mjs
// Creates D:/build/qa-fixtures/qa-rundetails and a long-path twin, registers them as
// "QA run details" and "QA run details long path". Remove with QA-214-218-cleanup.mjs.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const ROOT = 'D:/build/qa-fixtures';
const short = join(ROOT, 'qa-rundetails');
const longBase = join(ROOT, 'qa-rundetails-long');
const long = join(
  longBase,
  'segment-one-' + 'abcdefghij'.repeat(6),
  'segment-two-' + 'klmnopqrst'.repeat(5),
  'project-qa-long-path'
);

const files = {
  'package.json': JSON.stringify(
    {
      name: 'qa-rundetails',
      version: '1.0.0',
      scripts: { test: 'node test.js', build: 'node build.js' },
    },
    null,
    2
  ),
  'build.js': `console.log('building qa fixture');\nconsole.log('done');\n`,
  // The original QA-216 shape: npm prints "> node test.js", the test prints on both streams.
  'test.js': `const fs = require('fs');
const w = (fd, s) => { fs.writeSync(fd, s + '\\n'); const t = Date.now(); while (Date.now() - t < 5); };
w(1, 'running 2 tests');
w(1, 'ok 1 - subtotal adds up');
w(2, 'FAIL total price includes tax');
w(2, '  expected 120, got 100');
w(1, 'ran 2 tests, 1 failed');
process.exit(1);
`,
  // mix.js <lines> <exit> <gap ms>: line i goes to stdout when odd, stderr when even, numbered.
  'mix.js': `const fs = require('fs');
const n = Number(process.argv[2] ?? 40), code = Number(process.argv[3] ?? 0), gap = Number(process.argv[4] ?? 3);
for (let i = 1; i <= n; i++) {
  const tag = String(i).padStart(5, '0');
  fs.writeSync(i % 2 ? 1 : 2, (i % 2 ? 'O' : 'E') + tag + (i % 2 ? ' stdout' : ' stderr') + ' line ' + 'x'.repeat(40) + '\\n');
  const t = Date.now(); while (Date.now() - t < gap);
}
if (code) fs.writeSync(2, 'FAIL mix.js finished with errors\\n');
process.exit(code);
`,
  // flood.js: 20000 numbered lines with no gap, to push the writer's bounded queue.
  'flood.js': `const fs = require('fs');
for (let i = 1; i <= 20000; i++) fs.writeSync(i % 2 ? 1 : 2, (i % 2 ? 'O' : 'E') + String(i).padStart(5, '0') + ' ' + 'y'.repeat(80) + '\\n');
process.exit(1);
`,
  'envfail.js': `console.error('ERR_PNPM_LOCKFILE_CONFIG_MISMATCH Cannot proceed with the frozen installation.');
console.error('pnpm: the lockfile contains entries that the active policies reject');
process.exit(1);
`,
  'silent.js': `process.exit(3);\n`,
  '.portal/pipeline.yml': `version: 1
actions:
  qa-lint:
    name: QA Lint
    run: node mix.js 4 0 3
  qa-mix:
    name: QA Mix Fail
    run: node mix.js 40 1 3
  qa-mix-ok:
    name: QA Mix Ok
    run: node mix.js 40 0 3
  qa-long-fail:
    name: QA Long Fail
    run: node mix.js 3000 1 2
  qa-flood:
    name: QA Flood Fail
    run: node flood.js
  qa-env:
    name: QA Env Fail
    run: node envfail.js
  qa-silent:
    name: QA Silent Fail
    run: node silent.js
workflows:
  qa-ci:
    name: QA CI
    steps:
      - action: qa-lint
      - action: qa-mix
        needs: [qa-lint]
  qa-fan-missing:
    name: QA Fan Missing
    steps:
      - action: qa-lint
        foreach:
          items_file: missing-list.txt
`,
};

for (const dir of [short, long]) {
  mkdirSync(join(dir, '.portal'), { recursive: true });
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
}

const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const all = await invoke('get_all_projects');
for (const [name, dir] of [
  ['QA run details', short],
  ['QA run details long path', long],
]) {
  const existing = all.find((p) => p.name === name);
  if (existing) {
    console.log('exists', name, existing.id);
    continue;
  }
  const p = await invoke('create_project', { name, path: dir.split('\\').join('/') });
  console.log('created', name, p.id, 'test:', p.test_command, 'build:', p.build_command, 'path length', dir.length);
}
await app.done();
