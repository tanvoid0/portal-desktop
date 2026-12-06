// QA-289 verify: the Archive view of an archived-only project (pocket_portal, id 12 on instance 2). Read-only.
import { open } from './app.mjs';
const app = await open('tasks?project=12&view=archive');
await app.page.waitForTimeout(2500);
const t = (await app.page.locator('body').innerText()).replace(/\s+/g, ' ');
console.log(t.slice(t.indexOf('Search tasks'), t.indexOf('Search tasks') + 500));
console.log('shot', await app.shot('QA-289-after-archived-only-project-archive-view'));
await app.done();
