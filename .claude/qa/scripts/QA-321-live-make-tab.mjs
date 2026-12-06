// QA-321 live helper: create one tab with the given shell profile (stays open), print the tabs. CDP_PORT=9223 node ... "Git Bash"
import { open, newTab, tabsOf } from './term-helpers.mjs';
const app = await open('terminal'); const { page } = app; await page.waitForTimeout(3500);
const t = await newTab(page, process.argv[2] ?? 'Git Bash');
console.log('created', JSON.stringify(t), 'tabs', JSON.stringify((await tabsOf(page)).map((x) => x.title + ':' + x.shell)));
await app.done();
