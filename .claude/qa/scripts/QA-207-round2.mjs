// QA-207 round 2: Expo detection by package.json KEY and the Typecheck rules, on throwaway "QA V2 ..." projects
// created through the Create Project form (the owner's flow). Prints each project's Frameworks (from the form) and its Actions catalog.
//   node .claude/qa/scripts/QA-207-round2.mjs [only-slug ...]       (cleanup: node .claude/qa/scripts/QA-207-round2-cleanup.mjs)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { open } from './app.mjs';
import { dismissVault } from './util.mjs';

const ROOT = 'C:/Users/tanvo/AppData/Local/Temp/claude/s/176956187959/scratchpad/qa-verify2';
const say = (s) => `node -e "console.log('${s}')"`;
const scripts = { build: say('build'), lint: say('lint'), test: say('test') };
const ts = { typescript: '^5.3.0' };
const incl = { compilerOptions: { strict: true }, include: ['src'] };
const specs = [
  { slug: 'expo-real', name: 'QA V2 Expo Real', shot: 'expo-real', pkg: { scripts: { start: 'expo start' }, dependencies: { expo: '~51.0.0', react: '18.2.0', 'react-native': '0.74.5' }, devDependencies: ts }, files: { 'tsconfig.json': { extends: 'expo/tsconfig.base', include: ['**/*.ts', '**/*.tsx'] }, 'App.tsx': 'export default function App() { return null; }\n' } },
  { slug: 'expo-devdep-nots', name: 'QA V2 Expo DevDep NoTS', pkg: { scripts: { start: 'expo start' }, dependencies: { react: '18.2.0', 'react-native': '0.74.5' }, devDependencies: { expo: '~51.0.0' } }, files: { 'tsconfig.json': incl, 'src/a.ts': 'export const a = 1;\n' } },
  { slug: 'kw-only', name: 'QA V2 Expo Keyword Only', shot: 'expo-keyword-only', pkg: { keywords: ['expo', 'react-native'], scripts, dependencies: { react: '18.2.0' } } },
  { slug: 'peer-only', name: 'QA V2 Expo Peer Only', pkg: { scripts, peerDependencies: { expo: '*', react: '*' }, devDependencies: { react: '18.2.0' } } },
  { slug: 'statusbar-only', name: 'QA V2 Expo StatusBar Only', pkg: { scripts, dependencies: { 'expo-status-bar': '~1.12.1', 'react-native': '0.74.5', react: '18.2.0' } } },
  { slug: 'tc-script', name: 'QA V2 Typecheck Script', shot: 'typecheck-script', pkg: { scripts: { ...scripts, typecheck: 'tsc -p . --noEmit' }, devDependencies: ts }, files: { 'tsconfig.json': incl, 'src/a.ts': 'export const a = 1;\n' } },
  { slug: 'tc-dash-script', name: 'QA V2 Type-check Script', pkg: { scripts: { ...scripts, 'type-check': 'tsc -p . --noEmit' }, devDependencies: ts }, files: { 'tsconfig.json': incl, 'src/a.ts': 'export const a = 1;\n' } },
  { slug: 'tc-solution', name: 'QA V2 Solution Tsconfig', shot: 'solution-tsconfig', pkg: { scripts, devDependencies: ts }, files: { 'tsconfig.json': { files: [], references: [{ path: './tsconfig.app.json' }] }, 'tsconfig.app.json': incl, 'src/a.ts': 'export const a = 1;\n' } },
  { slug: 'tc-include', name: 'QA V2 Tsc Include', shot: 'tsc-include', pkg: { scripts, devDependencies: ts }, files: { 'tsconfig.json': incl, 'src/a.ts': 'export const a = 1;\n' } },
  { slug: 'tc-no-ts-dep', name: 'QA V2 Tsconfig No TS Dep', pkg: { scripts }, files: { 'tsconfig.json': incl, 'src/a.ts': 'export const a = 1;\n' } },
  { slug: 'svelte', name: 'QA V2 Svelte', shot: 'svelte', pkg: { type: 'module', scripts: { dev: 'vite dev', build: 'vite build', check: 'svelte-check', test: 'vitest run' }, devDependencies: { '@sveltejs/kit': '^2.0.0', svelte: '^5.0.0', vite: '^6.0.0', ...ts } }, files: { 'tsconfig.json': incl, 'svelte.config.js': 'export default {};\n', 'src/app.ts': 'export const x = 1;\n' } },
];
const only = process.argv.slice(2);
const w = (dir, rel, body) => { const p = join(dir, rel); mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, typeof body === 'string' ? body : JSON.stringify(body, null, 2)); };

const app = await open('projects/create');
const { page } = app;
for (const s of specs) {
  if (only.length && !only.includes(s.slug)) continue;
  const dir = join(ROOT, s.slug);
  w(dir, 'package.json', { name: s.slug, version: '1.0.0', ...s.pkg });
  for (const [rel, body] of Object.entries(s.files ?? {})) w(dir, rel, body);
  await page.goto(new URL('/projects/create', page.url()).href);
  await dismissVault(page, 800);
  await page.getByPlaceholder('C:\\projects\\my-app').fill(dir.replace(/\//g, '\\'));
  await page.getByPlaceholder('Filled from package.json or the folder name').fill(s.name);
  await page.waitForTimeout(4500);
  const fw = (await page.locator('main').innerText()).match(/Frameworks\s*\n([^\n]*)\n?([^\n]*)\n?([^\n]*)/)?.slice(1, 4).join(' ').replace(/Package Managers.*/, '').trim();
  await page.getByRole('button', { name: 'Create Project' }).click();
  await page.waitForURL(/\/projects\/\d+/, { timeout: 30000 }).catch(() => {});
  const id = page.url().match(/projects\/(\d+)/)?.[1];
  await page.goto(new URL(`/projects/${id}?tab=actions`, page.url()).href);
  await page.getByText('Install Dependencies').first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(6000);
  const txt = (await page.locator('main').innerText()).split('\n').map((x) => x.trim()).filter(Boolean).join(' | ');
  const cat = txt.slice(txt.indexOf('Actions | Install') > 0 ? txt.indexOf('Actions | Install') : 0).replace(/ \| local \| [^|]+\| /g, ' = ').replace(/ \| Run/g, '').slice(0, 520);
  console.log(`\n[${s.slug}] id=${id} form-frameworks: ${fw}\n  ${cat}`);
  if (s.shot) { await page.setViewportSize({ width: 1280, height: 1000 }); await page.waitForTimeout(400); console.log('  shot', await app.shot(`QA-207-after-r2-${s.shot}`)); await page.setViewportSize({ width: 1280, height: 800 }); }
}
await app.done();
