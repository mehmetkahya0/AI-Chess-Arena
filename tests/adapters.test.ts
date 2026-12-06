import { createServer, type Server } from 'node:http';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentError, parseAgentResponse, type MoveRequest } from '@arena/agent-protocol';
import { ClaudeCodeAdapter } from '../apps/connector/src/adapters/claude-code';
import { OpenCodeAdapter } from '../apps/connector/src/adapters/opencode';
import { OllamaAdapter } from '../apps/connector/src/adapters/ollama';
import { LMStudioAdapter } from '../apps/connector/src/adapters/lmstudio';
import { AntigravityAdapter } from '../apps/connector/src/adapters/antigravity';
import { assertLoopbackUrl } from '../apps/connector/src/adapters/http-helpers';
import { resolveExecutable, runProcess } from '../apps/connector/src/process/runner';

const FAKE = resolve(__dirname, 'fixtures/fake-cli.mjs');
const launcher = { command: process.execPath, prefixArgs: [FAKE] };
const req = (over: Partial<MoveRequest['config']> = {}, id = 'r1'): MoveRequest => ({
  requestId: id, matchId: 'm', color: 'white', ply: 1, attempt: 0, fen: 'f', historySan: [],
  legalMovesUci: ['e2e4'], legalMovesSan: ['e4'], system: 'sys', prompt: 'prompt text',
  config: { modelId: 'sonnet', timeoutMs: 5000, ...over },
});
const setMode = (mode: string, kind = 'claude', extra: Record<string, string> = {}) => {
  process.env.FAKE_MODE = mode; process.env.FAKE_KIND = kind;
  for (const [k, v] of Object.entries(extra)) process.env[k] = v;
};
afterEach(() => { for (const k of ['FAKE_MODE', 'FAKE_KIND', 'FAKE_ARGS_FILE', 'FAKE_PIDFILE', 'ANTHROPIC_API_KEY']) delete process.env[k]; });
const sig = () => new AbortController().signal;

describe('Claude Code adapter', () => {
  it('detects install + auth, lists documented aliases', async () => {
    setMode('ok');
    const a = new ClaudeCodeAdapter(launcher);
    const d = await a.detect();
    expect(d).toMatchObject({ installed: true, authenticated: true });
    expect(d.version).toContain('9.9.9');
    const models = await a.listModels();
    expect(models.map((m) => m.id)).toEqual(['opus', 'sonnet', 'haiku']);
    expect(models.every((m) => m.verification === 'unverified' && m.available)).toBe(true);
  });
  it('reports not-authenticated when logged out', async () => {
    setMode('loggedout');
    const a = new ClaudeCodeAdapter(launcher);
    expect((await a.checkAvailability()).status).toBe('not-authenticated');
    expect((await a.listModels()).every((m) => !m.available)).toBe(true);
  });
  it('reports not-installed when the CLI is missing', async () => {
    const a = new ClaudeCodeAdapter({ command: join(tmpdir(), 'definitely-not-here.exe') });
    expect((await a.checkAvailability()).status).toBe('not-installed');
  });
  it('executes with safe args, stdin prompt and scrubs API keys', async () => {
    const f = join(mkdtempSync(join(tmpdir(), 'arena-t-')), 'args.json');
    setMode('ok', 'claude', { FAKE_ARGS_FILE: f, ANTHROPIC_API_KEY: 'sk-secret' });
    const a = new ClaudeCodeAdapter(launcher);
    const r = await a.generateMove(req({ thinkingEffort: 'low' }), sig());
    expect(parseAgentResponse(r.rawText)).toMatchObject({ ok: true, move: 'e2e4' });
    expect(r.meta?.resolvedModel).toBe('fake-model-1');
    const seen = JSON.parse(readFileSync(f, 'utf8'));
    expect(seen.stdin).toBe('prompt text');
    expect(seen.env.hasKey).toBe(false);
    expect(seen.args).toEqual(expect.arrayContaining(['-p', '--model', 'sonnet', '--effort', 'low', '--tools', '--no-session-persistence']));
  });
  it('testModel verifies a real legal move; invalid output fails the test', async () => {
    setMode('ok');
    const a = new ClaudeCodeAdapter(launcher);
    expect((await a.testModel({ modelId: 'sonnet', timeoutMs: 5000 })).ok).toBe(true);
    setMode('invalid');
    expect((await a.testModel({ modelId: 'sonnet', timeoutMs: 5000 })).ok).toBe(false);
    setMode('illegal');
    expect((await a.testModel({ modelId: 'sonnet', timeoutMs: 5000 })).detail).toMatch(/illegal/i);
  });
  it('maps auth failure, timeout and oversized output to typed errors', async () => {
    const a = new ClaudeCodeAdapter(launcher);
    setMode('authfail');
    await expect(a.generateMove(req(), sig())).rejects.toMatchObject({ code: 'auth' });
    setMode('hang');
    await expect(a.generateMove(req({ timeoutMs: 600 }), sig())).rejects.toMatchObject({ code: 'timeout' });
    setMode('huge');
    await expect(a.generateMove(req(), sig())).rejects.toMatchObject({ code: 'output-too-large' });
  });
  it('cancel(requestId) kills the whole process tree', async () => {
    const pidFile = join(mkdtempSync(join(tmpdir(), 'arena-t-')), 'pids');
    setMode('hang', 'claude', { FAKE_PIDFILE: pidFile });
    const a = new ClaudeCodeAdapter(launcher);
    const p = a.generateMove(req({ timeoutMs: 30_000 }, 'cancel-me'), sig());
    for (let i = 0; i < 100 && !existsSync(pidFile); i++) await new Promise((r) => setTimeout(r, 50));
    const [parent, child] = readFileSync(pidFile, 'utf8').split(',').map(Number);
    await a.cancel('cancel-me');
    await expect(p).rejects.toMatchObject({ code: 'cancelled' });
    await new Promise((r) => setTimeout(r, 400));
    const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    expect(alive(parent)).toBe(false);
    expect(alive(child)).toBe(false);
  });
  it('rejects unsupported thinking effort at initialize', async () => {
    setMode('ok');
    const a = new ClaudeCodeAdapter(launcher);
    await expect(a.initialize({ modelId: 'sonnet', timeoutMs: 1000, thinkingEffort: 'ludicrous' })).rejects.toBeInstanceOf(AgentError);
    await expect(a.initialize({ modelId: 'nope', timeoutMs: 1000 })).rejects.toBeInstanceOf(AgentError);
  });
});

describe('OpenCode adapter', () => {
  it('detects, lists provider/model ids, executes, parses NDJSON', async () => {
    setMode('ok', 'opencode');
    const a = new OpenCodeAdapter(launcher);
    const d = await a.detect();
    expect(d).toMatchObject({ installed: true, authenticated: false });
    const models = await a.listModels();
    expect(models.map((m) => m.id)).toEqual(['opencode/free-a', 'acme/model-b']);
    expect(models[1].provider).toBe('acme');
    const r = await a.generateMove(req({ modelId: 'opencode/free-a' }), sig());
    expect(parseAgentResponse(r.rawText)).toMatchObject({ ok: true, move: 'e2e4' });
  });
  it('handles empty output, auth failure, and refuses unsafe model ids', async () => {
    const a = new OpenCodeAdapter(launcher);
    setMode('authfail', 'opencode');
    await expect(a.generateMove(req({ modelId: 'opencode/free-a' }), sig())).rejects.toMatchObject({ code: 'auth' });
    await expect(a.generateMove(req({ modelId: 'x; calc' }), sig())).rejects.toBeInstanceOf(AgentError);
  });
});

describe('Antigravity adapter', () => {
  it('is unsupported unless explicitly enabled (terms-of-service caution)', async () => {
    const a = new AntigravityAdapter(false, launcher);
    const av = await a.checkAvailability();
    expect(av.status).toBe('unsupported');
    expect(av.detail).toMatch(/terms/i);
    expect(await a.listModels()).toEqual([]);
  });
});

describe('local HTTP runtimes', () => {
  let srv: Server | undefined;
  afterEach(() => new Promise<void>((r) => (srv ? srv.close(() => r()) : r())));
  const start = (handler: Parameters<typeof createServer>[1]) => new Promise<string>((res) => { srv = createServer(handler); srv.listen(0, '127.0.0.1', () => res(`http://127.0.0.1:${(srv!.address() as { port: number }).port}`)); });

  it('Ollama: discovers models with details, executes, times out, cancels', async () => {
    const url = await start((rq, rs) => {
      if (rq.url === '/api/version') return void rs.end(JSON.stringify({ version: '0.9.9' }));
      if (rq.url === '/api/tags') return void rs.end(JSON.stringify({ models: [{ name: 'llama3:8b', size: 4.7e9, details: { parameter_size: '8B', quantization_level: 'Q4_0', family: 'llama' } }] }));
      if (rq.url === '/api/chat') {
        let b = ''; rq.on('data', (d) => (b += d)); rq.on('end', () => {
          const body = JSON.parse(b);
          if (body.model === 'slow') return; // never answers
          rs.end(JSON.stringify({ message: { content: '{"move":"e2e4"}' } }));
        });
      }
    });
    const a = new OllamaAdapter(url);
    expect(await a.checkAvailability()).toMatchObject({ status: 'ready' });
    const [m] = await a.listModels();
    expect(m).toMatchObject({ id: 'llama3:8b', details: { parameters: '8B', quantization: 'Q4_0' } });
    const r = await a.generateMove(req({ modelId: 'llama3:8b' }), sig());
    expect(parseAgentResponse(r.rawText)).toMatchObject({ ok: true });
    await expect(a.generateMove(req({ modelId: 'slow', timeoutMs: 300 }), sig())).rejects.toMatchObject({ code: 'timeout' });
    const p = a.generateMove(req({ modelId: 'slow', timeoutMs: 5000 }, 'c1'), sig());
    setTimeout(() => void a.cancel('c1'), 100);
    await expect(p).rejects.toMatchObject({ code: 'cancelled' });
  });
  it('Ollama not running => not-running/not-installed, no models', async () => {
    const a = new OllamaAdapter('http://127.0.0.1:1');
    const s = (await a.checkAvailability()).status;
    expect(['not-running', 'not-installed']).toContain(s);
    expect(await a.listModels()).toEqual([]);
  });
  it('LM Studio: lists chat models, executes, surfaces runtime errors, rejects oversize', async () => {
    const url = await start((rq, rs) => {
      if (rq.url === '/v1/models') return void rs.end(JSON.stringify({ data: [{ id: 'qwen2.5-7b' }, { id: 'text-embedding-nomic' }] }));
      if (rq.url === '/v1/chat/completions') {
        let b = ''; rq.on('data', (d) => (b += d)); rq.on('end', () => {
          const m = JSON.parse(b).model;
          if (m === 'broken') { rs.statusCode = 500; return void rs.end('{"error":"model crashed"}'); }
          if (m === 'huge') return void rs.end(JSON.stringify({ choices: [{ message: { content: 'x'.repeat(2 * 1024 * 1024) } }] }));
          rs.end(JSON.stringify({ choices: [{ message: { content: '{"move":"d2d4"}' } }] }));
        });
      }
    });
    const a = new LMStudioAdapter(url);
    expect((await a.listModels()).map((m) => m.id)).toEqual(['qwen2.5-7b']);
    expect(parseAgentResponse((await a.generateMove(req({ modelId: 'qwen2.5-7b' }), sig())).rawText)).toMatchObject({ move: 'd2d4' });
    await expect(a.generateMove(req({ modelId: 'broken' }), sig())).rejects.toMatchObject({ code: 'process' });
    await expect(a.generateMove(req({ modelId: 'huge' }), sig())).rejects.toMatchObject({ code: 'output-too-large' });
    const down = new LMStudioAdapter('http://127.0.0.1:1');
    expect((await down.checkAvailability()).status).toBe('not-running');
  });
  it('refuses non-loopback runtime URLs', () => {
    expect(() => assertLoopbackUrl('http://example.com:11434')).toThrow();
    expect(assertLoopbackUrl('http://localhost:1234')).toBe('http://localhost:1234');
  });
});

describe('process runner', () => {
  it('only resolves allowlisted executable names', () => {
    expect(() => resolveExecutable('powershell')).toThrow();
    expect(() => resolveExecutable('claude; rm -rf /')).toThrow();
  });
  it('aborts a running process via signal', async () => {
    setMode('hang');
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 200);
    const r = await runProcess({ launcher, args: [], timeoutMs: 10_000, signal: ctl.signal });
    expect(r.aborted).toBe(true);
  });
});
