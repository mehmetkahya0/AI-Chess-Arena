import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { clientMessageSchema, MAX_WS_MESSAGE_BYTES, type ConnectorInfo, type PairResponse, type ServerMessage } from '@arena/shared';
import type { ChessAgentAdapter } from '@arena/agent-protocol';
import { AgentManager } from '../discovery/registry.js';
import { isHostAllowed, isOriginAllowed } from '../security/origin.js';
import { PairingManager } from '../security/pairing.js';
import { MatchError, MatchService } from './match-service.js';

export interface ConnectorOptions {
  port: number;
  host?: string;
  simulation: boolean;
  adapters: ChessAgentAdapter[];
  webRoot?: string;
  extraOrigins?: string[];
  version?: string;
  log?: (msg: string) => void;
  pairingTtlMs?: number;
}

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.map': 'application/json' };

export interface Connector {
  server: Server;
  pairing: PairingManager;
  agents: AgentManager;
  matches: MatchService;
  info: ConnectorInfo;
  listen(): Promise<number>;
  close(): Promise<void>;
  port(): number;
}

export function createConnector(opts: ConnectorOptions): Connector {
  const log = opts.log ?? (() => {});
  const host = opts.host ?? '127.0.0.1';
  let port = opts.port;
  const extra = opts.extraOrigins ?? [];
  const agents = new AgentManager(opts.adapters);
  const pairing = new PairingManager(opts.pairingTtlMs);
  const info: ConnectorInfo = { name: 'ai-chess-arena-connector', version: opts.version ?? '0.1.0', simulation: opts.simulation, startedAt: Date.now(), instanceId: randomUUID() };
  const clients = new Set<WebSocket>();
  const authed = new Set<WebSocket>();

  const send = (ws: WebSocket, msg: ServerMessage) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };
  const broadcast = (msg: ServerMessage) => authed.forEach((ws) => send(ws, msg));
  const matches = new MatchService(agents, opts.simulation, (event, snapshot) => {
    broadcast({ type: 'event', event });
    broadcast({ type: 'snapshot', snapshot });
  });

  // ---------------------------------------------------------------- HTTP
  const setCors = (req: IncomingMessage, res: ServerResponse) => {
    const origin = req.headers.origin;
    if (origin && isOriginAllowed(origin, port, extra)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'content-type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    }
  };
  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  const csp = () => `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws://127.0.0.1:${port} ws://localhost:${port}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`;

  function serveStatic(req: IncomingMessage, res: ServerResponse) {
    const root = opts.webRoot ? resolve(opts.webRoot) : '';
    if (!root || !existsSync(join(root, 'index.html'))) {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('AI Chess Arena connector is running.\nThe web app has not been built (run `npm run build`) — or use the dev server on http://127.0.0.1:5173.\n');
      return;
    }
    const url = new URL(req.url ?? '/', 'http://x');
    let rel: string;
    try { rel = decodeURIComponent(url.pathname); } catch { res.writeHead(400).end(); return; }
    let file = normalize(join(root, rel));
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    if (!existsSync(file) || !statSync(file).isFile()) file = join(root, 'index.html'); // SPA fallback
    const ext = extname(file).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] ?? 'application/octet-stream',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'content-security-policy': csp(),
      'cache-control': ext === '.html' ? 'no-store' : 'public, max-age=3600',
    });
    res.end(readFileSync(file));
  }

  const server = createServer((req, res) => {
    if (!isHostAllowed(req.headers.host, port)) { res.writeHead(421).end('Bad host'); return; } // DNS-rebinding guard
    const path = (req.url ?? '/').split('?')[0];
    if (path.startsWith('/api/')) {
      const origin = req.headers.origin;
      if (origin && !isOriginAllowed(origin, port, extra)) return void json(res, 403, { error: 'Origin not allowed' });
      setCors(req, res);
      if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
      if (path === '/api/info' && req.method === 'GET') return void json(res, 200, { ...info, pairingRequired: true });
      if (path === '/api/pair' && req.method === 'POST') {
        // Browsers always send Origin on cross-origin POST; require it so non-browser/CSRF-style callers are refused.
        if (!origin) return void json(res, 403, { error: 'Origin required' });
        if (!/^application\/json/i.test(req.headers['content-type'] ?? '')) return void json(res, 415, { error: 'JSON required' });
        let size = 0; const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => { size += c.length; if (size > 1024) req.destroy(); else chunks.push(c); });
        req.on('end', () => {
          let code = '';
          try { code = String((JSON.parse(Buffer.concat(chunks).toString()) as { code?: string }).code ?? ''); } catch { /* invalid */ }
          const token = code ? pairing.pair(code) : null;
          if (!token) return void setTimeout(() => json(res, 401, { error: pairing.isCodeActive() ? 'Wrong pairing code.' : 'Pairing code expired or locked. Press Enter in the connector terminal for a new one.' }), 600);
          log('Browser paired.');
          json(res, 200, { token, connector: info } satisfies PairResponse);
        });
        return;
      }
      return void json(res, 404, { error: 'Not found' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    serveStatic(req, res);
  });

  // ---------------------------------------------------------------- WebSocket
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WS_MESSAGE_BYTES });
  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head) => {
    const reject = (code: number) => { socket.write(`HTTP/1.1 ${code} Forbidden\r\nConnection: close\r\n\r\n`); socket.destroy(); };
    if ((req.url ?? '').split('?')[0] !== '/ws') return reject(404);
    if (!isHostAllowed(req.headers.host, port)) return reject(421);
    if (!isOriginAllowed(req.headers.origin, port, extra)) return reject(403); // missing/foreign Origin => refuse
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws));
  });

  function onConnection(ws: WebSocket) {
    clients.add(ws);
    let isAuthed = false;
    let count = 0;
    const rate = setInterval(() => { count = 0; }, 1000);
    const authTimer = setTimeout(() => { if (!isAuthed) ws.close(4401, 'auth timeout'); }, 5000);

    ws.on('message', async (data, isBinary) => {
      if (isBinary || ++count > 60) return void ws.close(1008, 'bad traffic');
      let raw: unknown;
      try { raw = JSON.parse(data.toString()); } catch { return void ws.close(1003, 'invalid json'); }
      const parsed = clientMessageSchema.safeParse(raw);
      const id = typeof (raw as { id?: unknown })?.id === 'string' ? (raw as { id: string }).id.slice(0, 64) : 'unknown';
      if (!parsed.success) return void send(ws, { type: 'response', id, ok: false, error: 'Invalid message', code: 'invalid-message' });
      const msg = parsed.data;
      if (!isAuthed) {
        if (msg.type !== 'auth' || !pairing.validate(msg.token)) { send(ws, { type: 'response', id, ok: false, error: 'Unauthorized', code: 'unauthorized' }); return void ws.close(4401, 'unauthorized'); }
        isAuthed = true; authed.add(ws); clearTimeout(authTimer);
        send(ws, { type: 'response', id, ok: true });
        send(ws, { type: 'connector', info });
        if (agents.getCached().length === 0) await agents.discover();
        send(ws, { type: 'agents', agents: agents.getCached() });
        return;
      }
      try {
        const data = await handle(msg);
        send(ws, { type: 'response', id: msg.id, ok: true, data });
      } catch (e) {
        send(ws, { type: 'response', id: msg.id, ok: false, error: e instanceof Error ? e.message : 'Error', code: e instanceof MatchError ? 'match-error' : 'error' });
      }
    });
    ws.on('close', () => {
      clearInterval(rate); clearTimeout(authTimer); clients.delete(ws); authed.delete(ws);
      const m = matches.current;
      if (authed.size === 0 && m && !m.isTerminal() && m.getPhase() !== 'PAUSED') { m.pause('Browser disconnected — match paused'); log('Last browser disconnected; active match paused.'); }
    });
    ws.on('error', () => {});
  }

  async function handle(msg: ReturnType<typeof clientMessageSchema.parse>): Promise<unknown> {
    switch (msg.type) {
      case 'auth': return undefined;
      case 'agents.list': return { agents: agents.getCached() };
      case 'agents.refresh': { agents.ids().forEach((i) => (agents.get(i) as unknown as { clearMemo?: () => void }).clearMemo?.()); const a = await agents.discover(); broadcast({ type: 'agents', agents: a }); return { agents: a }; }
      case 'agents.test': {
        if (!agents.has(msg.adapterId)) throw new MatchError('Unknown agent.');
        const r = await agents.test(msg.adapterId, { modelId: msg.modelId, thinkingEffort: msg.thinkingEffort, timeoutMs: 120_000 });
        broadcast({ type: 'agents', agents: agents.getCached() });
        return r;
      }
      case 'match.start': return { matchId: await matches.start(msg.config) };
      case 'match.pause': return { ok: matches.need().pause() };
      case 'match.resume': return { ok: await matches.need().resume() };
      case 'match.stop': return { ok: matches.need().stop() };
      case 'match.resign': return { ok: matches.need().resign(msg.color) };
      case 'match.retry': return { ok: matches.need().retryTurn() };
      case 'match.step': return { ok: matches.need().step() };
      case 'match.humanMove': { const r = matches.need().submitHumanMove(msg.move); if (!r.ok) throw new MatchError(r.error ?? 'Illegal move'); return { ok: true }; }
      case 'match.current': return matches.stateFor();
      case 'match.ack': matches.ack(msg.matchId); return { ok: true };
    }
  }

  return {
    server, pairing, agents, matches, info,
    port: () => port,
    listen: () => new Promise<number>((res, rej) => {
      server.once('error', rej);
      server.listen(opts.port, host, () => { port = (server.address() as { port: number }).port; res(port); });
    }),
    close: async () => {
      matches.current?.stop('Connector shutting down');
      for (const a of opts.adapters) await a.dispose().catch(() => {});
      clients.forEach((c) => c.terminate());
      wss.close();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
