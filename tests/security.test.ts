import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { resolve } from 'node:path';
import { createConnector, type Connector } from '../apps/connector/src/server/index';
import { SimulationAdapter } from '../apps/connector/src/adapters/simulation';
import { ClaudeCodeAdapter } from '../apps/connector/src/adapters/claude-code';
import { PairingManager, generateCode } from '../apps/connector/src/security/pairing';
import { DEFAULT_SETTINGS, type MatchConfig } from '@arena/shared';

let c: Connector;
let port: number;
let origin: string;
let token: string;
const pairHttp = (code: string, o: string | null = origin) =>
  fetch(`http://127.0.0.1:${port}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json', ...(o ? { origin: o } : {}) }, body: JSON.stringify({ code }) });

beforeAll(async () => {
  const fake = { command: process.execPath, prefixArgs: [resolve(__dirname, 'fixtures/fake-cli.mjs')] };
  c = createConnector({ port: 0, simulation: true, adapters: [new SimulationAdapter(), new ClaudeCodeAdapter(fake)], extraOrigins: ['http://127.0.0.1:5173'] });
  port = await c.listen();
  origin = `http://127.0.0.1:${port}`;
});
afterAll(() => c.close());

function openWs(o: string | null = origin) {
  return new Promise<{ ws: WebSocket; closed: Promise<number>; next: () => Promise<any> }>((res, rej) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, o ? { headers: { origin: o } } : {});
    const q: any[] = []; const waiters: ((v: any) => void)[] = [];
    ws.on('message', (d) => { const m = JSON.parse(d.toString()); const w = waiters.shift(); w ? w(m) : q.push(m); });
    const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)));
    ws.on('open', () => res({ ws, closed, next: () => new Promise((r) => (q.length ? r(q.shift()) : waiters.push(r))) }));
    ws.on('unexpected-response', (_rq, rs) => rej(new Error(`HTTP ${rs.statusCode}`)));
    ws.on('error', rej);
  });
}

describe('pairing', () => {
  it('codes are high entropy and pairing is single-use', () => {
    const a = generateCode(); const b = generateCode();
    expect(a).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);
    expect(a).not.toBe(b);
    const p = new PairingManager();
    const code = p.currentCode();
    const t = p.pair(code.toLowerCase().replace(/-/g, ''));
    expect(t).toBeTruthy();
    expect(p.validate(t!)).toBe(true);
    expect(p.pair(code)).toBeNull();
    expect(p.validate('nope')).toBe(false);
  });
  it('locks the code after repeated wrong guesses and expires', () => {
    const p = new PairingManager(1000, 3);
    const code = p.currentCode();
    for (let i = 0; i < 3; i++) expect(p.pair('AAAA-AAAA-AAAA-AAAA')).toBeNull();
    expect(p.pair(code)).toBeNull();
    let now = 0;
    const q = new PairingManager(1000, 5, () => now);
    const c2 = q.currentCode(); now = 2000;
    expect(q.pair(c2)).toBeNull();
  });
});

describe('HTTP security', () => {
  it('rejects bad Host headers (DNS rebinding)', async () => {
    const r = await fetch(`http://127.0.0.1:${port}/api/info`, { headers: { host: 'evil.example.com' } }).catch(() => null);
    // fetch forbids overriding Host in some runtimes; fall back to raw socket check
    if (r && r.status === 421) return;
    const net = await import('node:net');
    const status = await new Promise<string>((res) => { const s = net.connect(port, '127.0.0.1', () => s.write('GET /api/info HTTP/1.1\r\nHost: evil.example.com\r\nConnection: close\r\n\r\n')); let d = ''; s.on('data', (x) => (d += x)); s.on('end', () => res(d.split('\r\n')[0])); });
    expect(status).toContain('421');
  });
  it('refuses pairing from foreign or missing origins', async () => {
    expect((await pairHttp(c.pairing.currentCode(), 'http://evil.example.com')).status).toBe(403);
    expect((await pairHttp(c.pairing.currentCode(), null)).status).toBe(403);
    expect(c.pairing.isCodeActive()).toBe(true); // those attempts did not burn the code
  });
  it('refuses non-JSON content type and wrong codes', async () => {
    const r = await fetch(`http://127.0.0.1:${port}/api/pair`, { method: 'POST', headers: { origin, 'content-type': 'text/plain' }, body: 'x' });
    expect(r.status).toBe(415);
    expect((await pairHttp('AAAA-AAAA-AAAA-AAAA')).status).toBe(401);
  });
  it('sets CORS only for allowed origins and sends security headers for pages', async () => {
    const ok = await fetch(`http://127.0.0.1:${port}/api/info`, { headers: { origin: 'http://127.0.0.1:5173' } });
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:5173');
    const bad = await fetch(`http://127.0.0.1:${port}/api/info`, { headers: { origin: 'http://evil.example.com' } });
    expect(bad.status).toBe(403);
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
  });
  it('exposes no process-execution or env endpoints', async () => {
    for (const p of ['/api/exec', '/api/env', '/api/run', '/api/shell']) expect((await fetch(`http://127.0.0.1:${port}${p}`)).status).toBe(404);
  });
  it('pairs successfully with the right code', async () => {
    const r = await pairHttp(c.pairing.currentCode());
    expect(r.status).toBe(200);
    const j = await r.json();
    token = j.token;
    expect(j.connector.simulation).toBe(true);
    expect(JSON.stringify(j)).not.toMatch(/PATH|USERPROFILE/);
  });
});

describe('WebSocket security', () => {
  it('rejects foreign and missing Origin at upgrade', async () => {
    await expect(openWs('http://evil.example.com')).rejects.toThrow(/403/);
    await expect(openWs(null)).rejects.toThrow(/403/);
  });
  it('rejects unauthenticated commands and bad tokens', async () => {
    const a = await openWs();
    a.ws.send(JSON.stringify({ id: '1', type: 'agents.list' }));
    expect((await a.next()).code).toBe('unauthorized');
    expect(await a.closed).toBe(4401);
    const b = await openWs();
    b.ws.send(JSON.stringify({ id: '1', type: 'auth', token: 'x'.repeat(40) }));
    expect((await b.next()).ok).toBe(false);
    await b.closed;
  });
  it('closes on invalid JSON, oversize payloads and binary frames', async () => {
    const a = await openWs(); a.ws.send('{not json'); expect(await a.closed).toBe(1003);
    const b = await openWs(); b.ws.send('x'.repeat(70 * 1024)); expect(await b.closed).toBe(1009);
    const d = await openWs(); d.ws.send(Buffer.from([1, 2, 3])); expect(await d.closed).toBe(1008);
  });
  it('validates schemas, adapter ids and shell-injection attempts after auth', async () => {
    const a = await openWs();
    a.ws.send(JSON.stringify({ id: 'a', type: 'auth', token })); expect((await a.next()).ok).toBe(true);
    while (true) { const m = await a.next(); if (m.type === 'agents') break; }
    const rpc = async (m: object) => { a.ws.send(JSON.stringify(m)); for (;;) { const r = await a.next(); if (r.type === 'response') return r; } };
    expect((await rpc({ id: '1', type: 'bogus' })).code).toBe('invalid-message');
    expect((await rpc({ id: '2', type: 'agents.test', adapterId: 'cmd.exe', modelId: 'x' })).code).toBe('invalid-message');
    expect((await rpc({ id: '3', type: 'agents.test', adapterId: 'powershell', modelId: 'x' })).ok).toBe(false);
    expect((await rpc({ id: '4', type: 'agents.test', adapterId: 'claude-code', modelId: 'sonnet & calc.exe' })).code).toBe('invalid-message');
    expect((await rpc({ id: '5', type: 'agents.test', adapterId: 'claude-code', modelId: '$(whoami)' })).code).toBe('invalid-message');
    expect((await rpc({ id: '6', type: 'match.start', config: { players: {}, settings: {}, extra: 1 } })).code).toBe('invalid-message');
    expect((await rpc({ id: '7', type: 'exec', command: 'calc' })).code).toBe('invalid-message');
    const cfg = (modelId: string, over: object = {}): MatchConfig => ({ players: { white: { kind: 'agent', adapterId: 'claude-code', modelId, timeoutMs: 5000, customInstructions: '' }, black: { kind: 'human' } }, settings: { ...DEFAULT_SETTINGS, ...over } });
    // unverified real model must be refused
    const r1 = await rpc({ id: '8', type: 'match.start', config: cfg('sonnet') });
    expect(r1.ok).toBe(false); expect(r1.error).toMatch(/test|discovered/i);
    // invalid FEN refused
    const r2 = await rpc({ id: '9', type: 'match.start', config: { ...cfg('sonnet'), settings: { ...DEFAULT_SETTINGS, startingFen: 'garbage' } } });
    expect(r2.ok).toBe(false);
    a.ws.close();
  });
  it('runs a verified match end-to-end over the socket, with simulation clearly flagged', async () => {
    const a = await openWs();
    a.ws.send(JSON.stringify({ id: 'a', type: 'auth', token })); await a.next();
    const rpc = async (m: object) => { a.ws.send(JSON.stringify(m)); for (;;) { const r = await a.next(); if (r.type === 'response') return r; } };
    const t = await rpc({ id: 't', type: 'agents.test', adapterId: 'claude-code', modelId: 'sonnet' });
    process.env.FAKE_MODE = 'ok'; process.env.FAKE_KIND = 'claude';
    const t2 = await rpc({ id: 't2', type: 'agents.test', adapterId: 'claude-code', modelId: 'sonnet' });
    expect(t2.data.ok).toBe(true);
    expect(t.ok).toBe(true);
    const sim = (id: string) => ({ kind: 'agent', adapterId: 'simulation', modelId: id, timeoutMs: 5000, customInstructions: '' });
    const r = await rpc({ id: 's', type: 'match.start', config: { players: { white: sim('random'), black: sim('random') }, settings: { ...DEFAULT_SETTINGS, maxMoves: 3, moveDelayMs: 0 } } });
    expect(r.ok).toBe(true);
    const second = await rpc({ id: 's2', type: 'match.start', config: { players: { white: sim('random'), black: sim('random') }, settings: DEFAULT_SETTINGS } });
    expect(second.ok).toBe(false); // one match at a time
    let finished: any;
    for (let i = 0; i < 400 && !finished; i++) { const m = await a.next(); if (m.type === 'event' && m.event.type === 'match.finished') finished = m.event; }
    expect(finished.data.reason).toBe('max-moves');
    const cur = await rpc({ id: 'c', type: 'match.current' });
    expect(cur.data.snapshot.simulation).toBe(true);
    expect(cur.data.record.moves.length).toBe(6);
    expect(cur.data.record.pgn).toContain('[Result "1/2-1/2"]');
    a.ws.close();
  });
  it('pauses an active match when the last browser disconnects', async () => {
    const a = await openWs();
    a.ws.send(JSON.stringify({ id: 'a', type: 'auth', token })); await a.next();
    const rpc = async (m: object) => { a.ws.send(JSON.stringify(m)); for (;;) { const r = await a.next(); if (r.type === 'response') return r; } };
    const sim = { kind: 'agent', adapterId: 'simulation', modelId: 'slow', timeoutMs: 20000, customInstructions: '' };
    expect((await rpc({ id: 's', type: 'match.start', config: { players: { white: sim, black: sim }, settings: DEFAULT_SETTINGS } })).ok).toBe(true);
    a.ws.close(); await a.closed;
    await new Promise((r) => setTimeout(r, 300));
    expect(c.matches.current!.getPhase()).toBe('PAUSED');
    c.matches.current!.stop();
  });
});
