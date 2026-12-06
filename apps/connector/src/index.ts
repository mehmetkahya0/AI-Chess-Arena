import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONNECTOR_PORT } from '@arena/shared';
import { buildAdapters } from './adapters/index.js';
import { createConnector } from './server/index.js';

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const val = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };

const port = Number(val('port') ?? process.env.ARENA_PORT ?? DEFAULT_CONNECTOR_PORT);
const simulation = flag('simulation') || process.env.ARENA_SIMULATION === '1';
const dev = flag('dev');
const here = dirname(fileURLToPath(import.meta.url));
const candidates = [val('web-root'), join(here, 'web'), join(here, '..', '..', 'web', 'dist')].filter(Boolean) as string[];
const webRoot = candidates.find((c) => existsSync(join(c, 'index.html')));
const extraOrigins = [...(dev ? ['http://127.0.0.1:5173', 'http://localhost:5173'] : []), ...(val('allow-origin') ? [val('allow-origin')!] : [])];

const connector = createConnector({
  port, simulation, webRoot, extraOrigins,
  adapters: buildAdapters({ simulation, enableAntigravity: flag('enable-antigravity') }),
  log: (m) => console.log(`[connector] ${m}`),
});

const showCode = () => {
  const code = connector.pairing.currentCode() || connector.pairing.newCode();
  console.log(`\n  Pairing code: ${code}   (single use, valid 10 minutes)`);
  console.log(`  Open: http://127.0.0.1:${connector.port()}/#pair=${code}\n`);
};

connector.listen().then((p) => {
  console.log(`\nAI Chess Arena connector listening on http://127.0.0.1:${p} (loopback only)`);
  if (simulation) console.log('  ** SIMULATION MODE: built-in test agents are enabled. They are not AI models. **');
  if (!webRoot) console.log('  (web app not built; in dev use http://127.0.0.1:5173)');
  showCode();
  console.log('  Press Enter to generate a new pairing code. Ctrl+C to quit.');
  process.stdin.on('data', () => { connector.pairing.newCode(); showCode(); });
}).catch((e) => { console.error(`Failed to start: ${e.message}`); process.exit(1); });

const shutdown = () => { connector.close().finally(() => process.exit(0)); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
