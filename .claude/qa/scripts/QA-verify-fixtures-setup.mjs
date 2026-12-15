// Fixtures for verifying QA-202/203/204/207/231 on the dev daemon (browser mode, :1420 -> :18421).
//   node .claude/qa/scripts/QA-verify-fixtures-setup.mjs
// Writes throwaway folders under the session scratchpad and registers them as "QA Verify ..." projects.
// Remove with QA-verify-fixtures-cleanup.mjs (deletes only projects named "QA Verify ...", never the folders' parents).
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { open } from './app.mjs';

const ROOT = 'C:/Users/tanvo/AppData/Local/Temp/claude/s/176956187959/scratchpad/qa-verify';
const w = (dir, rel, body) => {
  const p = join(dir, rel);
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, typeof body === 'string' ? body : JSON.stringify(body, null, 2));
};
const say = (s) => `node -e "console.log('${s}')"`;
const pkg = (name) => ({
  name,
  version: '1.0.0',
  scripts: { test: say(name + ' test ok'), lint: say(name + ' lint ok'), build: say(name + ' build ok') },
});

const runs = join(ROOT, 'qa-verify-runs');
w(runs, 'package.json', pkg('qa-verify-runs'));
w(runs, 'sub/marker.txt', 'module folder inside the project');
w(
  runs,
  '.portal/pipeline.yml',
  `version: 1
actions:
  qa-hello:
    name: QA Hello
    run: ${say('hello')}
  qa-in-sub:
    name: QA In Sub
    run: ${say('in sub')}
    cwd: sub
  qa-second:
    name: QA Second
    run: ${say('second')}
workflows:
  qa-flow:
    name: QA Flow
    steps:
      - action: qa-hello
      - action: qa-second
        needs: [qa-hello]
`
);
for (const n of ['one', 'two']) {
  const d = join(ROOT, `qa-verify-gone-${n}`);
  w(d, 'package.json', pkg(`qa-verify-gone-${n}`));
}
const expoPkg = (name, extra = {}) => ({
  name,
  version: '1.0.0',
  main: 'expo/AppEntry.js',
  scripts: { start: 'expo start', android: 'expo start --android', ios: 'expo start --ios', web: 'expo start --web', ...extra },
  dependencies: { expo: '~51.0.0', 'expo-status-bar': '~1.12.1', react: '18.2.0', 'react-native': '0.74.5' },
  devDependencies: { '@babel/core': '^7.20.0', '@types/react': '~18.2.79', typescript: '~5.3.3' },
  private: true,
});
for (const [dir, name, extra] of [
  ['qa-verify-expo', 'qa-verify-expo', {}],
  ['qa-verify-expo-test', 'qa-verify-expo-test', { test: 'jest --watchAll' }],
]) {
  const d = join(ROOT, dir);
  w(d, 'package.json', expoPkg(name, extra));
  w(d, 'app.json', { expo: { name, slug: name } });
  w(d, 'tsconfig.json', { extends: 'expo/tsconfig.base', compilerOptions: { strict: true } });
  w(d, 'App.tsx', `import { Text, View } from 'react-native';\nexport default function App(): JSX.Element {\n  return <View><Text>${name}</Text></View>;\n}\n`);
}

const app = await open('projects');
const { page } = app;
const rpc = (cmd, args = {}) =>
  page.evaluate(async ([c, a]) => {
    const r = await fetch('/rpc/' + c, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(a) });
    const t = await r.text();
    if (!r.ok) throw new Error(c + ' ' + r.status + ' ' + t);
    return t ? JSON.parse(t) : null;
  }, [cmd, args]);
const all = await rpc('get_all_projects');
console.log('projects in dev data:', all.length);
const fixtures = [
  ['QA Verify Runs', 'qa-verify-runs'],
  ['QA Verify Gone One', 'qa-verify-gone-one'],
  ['QA Verify Gone Two', 'qa-verify-gone-two'],
  ['QA Verify Expo', 'qa-verify-expo'],
  ['QA Verify Expo Test', 'qa-verify-expo-test'],
];
for (const [name, dir] of fixtures) {
  if (all.find((p) => p.name === name)) { console.log('exists', name); continue; }
  const p = await rpc('create_project', { name, path: join(ROOT, dir).split('\\').join('/') });
  console.log('created', name, 'id', p.id, 'test:', p.test_command ?? p.testCommand);
}
await app.done();
