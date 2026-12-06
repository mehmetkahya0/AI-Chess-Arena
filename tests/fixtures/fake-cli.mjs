// Fake CLI used by adapter tests. Behaviour is selected with FAKE_MODE. Impersonates claude / opencode.
import { writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
const a = process.argv.slice(2);
const mode = process.env.FAKE_MODE ?? 'ok';
const kind = process.env.FAKE_KIND ?? 'claude';
let stdin = '';
const readStdin = () => new Promise((r) => { process.stdin.on('data', (d) => (stdin += d)); process.stdin.on('end', r); });
if (a[0] === '--version' || a[0] === '-v') { console.log(kind === 'claude' ? '9.9.9 (Claude Code)' : 'opencode v9.9.9'); process.exit(0); }
if (kind === 'claude' && a[0] === 'auth') { console.log(JSON.stringify({ loggedIn: mode !== 'loggedout', authMethod: 'claude.ai' })); process.exit(0); }
if (kind === 'opencode' && a[0] === 'auth') { console.log('No authenticated integrations'); process.exit(0); }
if (kind === 'opencode' && a[0] === 'models') { console.log('opencode/free-a\nacme/model-b'); process.exit(0); }
await readStdin();
if (process.env.FAKE_ARGS_FILE) writeFileSync(process.env.FAKE_ARGS_FILE, JSON.stringify({ args: a, stdin, env: { hasKey: !!process.env.ANTHROPIC_API_KEY } }));
const reply = (text) => {
  if (kind === 'claude') console.log(JSON.stringify({ is_error: false, result: text, structured_output: text.startsWith('{') ? JSON.parse(text) : undefined, modelUsage: { 'fake-model-1': {} } }));
  else console.log(JSON.stringify({ type: 'step_start' }) + '\n' + JSON.stringify({ type: 'text', part: { text } }));
};
if (mode === 'ok') reply('{"move":"e2e4","explanation":"center"}');
else if (mode === 'invalid') reply('I would like to play a pawn move.');
else if (mode === 'illegal') reply('{"move":"e2e5"}');
else if (mode === 'authfail') { console.error('Error: Not logged in. Please run login.'); process.exit(1); }
else if (mode === 'huge') { process.stdout.write('x'.repeat(3 * 1024 * 1024)); }
else if (mode === 'hang') {
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
  if (process.env.FAKE_PIDFILE) writeFileSync(process.env.FAKE_PIDFILE, `${process.pid},${child.pid}`);
  setInterval(() => {}, 1000);
} else reply('{"move":"e2e4"}');
