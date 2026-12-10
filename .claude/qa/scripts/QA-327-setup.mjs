// QA-327 live: a pipeline.yml action's cwd + env must apply to catalog runs.
// Step 1 (this file): makes the fixture folder under D:\build\qa-fixtures\qa327 and registers it as project "QA cwd env".
//   (from D:\projects\portal-desktop)  CDP_PORT=9223 node <this file>
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const dir = 'D:\\build\\qa-fixtures\\qa327';
rmSync(dir, { recursive: true, force: true });
mkdirSync(join(dir, '.portal'), { recursive: true });
mkdirSync(join(dir, 'server'), { recursive: true });
const show = `console.log('QA_CWD=' + process.cwd());
console.log('QA_FOO=' + process.env.FOO);
console.log('QA_LIT=' + process.env.LIT);
console.log('QA_ITEM=' + process.env.ITEM);
`;
writeFileSync(join(dir, 'show.js'), show);
writeFileSync(join(dir, 'server', 'show.js'), show);
writeFileSync(
  join(dir, '.portal', 'pipeline.yml'),
  `version: 1
actions:
  qa-where:
    name: QA Where
    run: node show.js
    cwd: server
    env: { FOO: bar, LIT: "keep-\${NOPE}" }
  qa-root:
    name: QA Root
    run: node show.js
workflows:
  qa-plain-wf:
    name: QA Plain WF
    steps:
      - { action: qa-where }
  qa-fan-wf:
    name: QA Fan WF
    steps:
      - { action: qa-where, foreach: { items: [alpha] } }
`
);

const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const existing = (await invoke('get_all_projects')).find((p) => p.name === 'QA cwd env');
if (existing) {
  console.log('project already exists', existing.id);
} else {
  const project = await invoke('create_project', { name: 'QA cwd env', path: dir.replace(/\\/g, '/') });
  console.log('created project', project.id);
}
await app.done();
