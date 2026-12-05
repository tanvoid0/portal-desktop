// Print stored history rows (rpc 18422) for a tab id; newest first.   node QA-307-308-pass2-stored-rows.mjs <tabId>
import { rpc } from './term-helpers.mjs';
const rows = await rpc('load_command_history', { tabId: process.argv[2] });
console.log(rows.length, 'rows');
for (const r of rows) console.log(JSON.stringify([r.command.slice(0, 40), r.exit_code, r.duration, (r.output || '').trim().replace(/\s+/g, ' ').slice(0, 30)]));
