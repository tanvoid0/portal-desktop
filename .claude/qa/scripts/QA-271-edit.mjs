// Edit form of an existing project: repointing the path must not append the new directory's detections.
import { open } from './app.mjs';
const [S, id, dir] = process.argv.slice(2);
const app = await open('projects/edit/' + id); const p = app.page;
await p.waitForTimeout(3500);
const chips = () => p.evaluate(() => [...document.querySelectorAll('[data-slot=badge], span')].filter(e=>e.children.length===1&&e.querySelector('svg')&&e.textContent.trim()).map(e=>e.textContent.trim()));
console.log('before', JSON.stringify(await chips()), await p.locator('#folder-picker-input').inputValue());
const f = p.locator('#folder-picker-input');
await f.fill(S + '/' + dir); await f.blur(); await p.waitForTimeout(1800);
console.log('after', JSON.stringify(await chips()));
await app.shot('sweep-projects-edit-path-repoint');
await app.done();
