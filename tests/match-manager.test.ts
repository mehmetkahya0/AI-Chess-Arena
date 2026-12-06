import { describe, expect, it } from 'vitest';
import { AgentError, type AgentMoveResult, type ChessAgentAdapter, type MoveRequest } from '@arena/agent-protocol';
import { MatchManager, type PlayerRuntime } from '@arena/match-engine';
import { DEFAULT_SETTINGS, type MatchConfig, type MatchSettings, type PlayerMeta } from '@arena/shared';

type Script = (req: MoveRequest, signal: AbortSignal) => Promise<string> | string;

function mockAdapter(id: string, script: Script): ChessAgentAdapter & { calls: MoveRequest[]; cancelled: string[] } {
  const calls: MoveRequest[] = [];
  const cancelled: string[] = [];
  return {
    id, name: id, provider: 'mock', executionMethod: 'mock', calls, cancelled,
    detect: async () => ({ installed: true, authenticated: true, detail: '' }),
    getCapabilities: () => ({ maxOutputTokens: false, structuredOutput: false, cancellation: true }),
    listModels: async () => [],
    checkAvailability: async () => ({ status: 'ready', detail: '' }),
    initialize: async () => {},
    testModel: async () => ({ ok: true, durationMs: 0, detail: '' }),
    generateMove: async (req, signal) => {
      calls.push(req);
      const text = await new Promise<string>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new AgentError('cancelled', 'cancelled')), { once: true });
        Promise.resolve(script(req, signal)).then(resolve, reject);
      });
      return { requestId: req.requestId, rawText: text, durationMs: 1 } satisfies AgentMoveResult;
    },
    cancel: async (r) => { cancelled.push(r); },
    dispose: async () => {},
  };
}
const meta = (id: string): PlayerMeta => ({ kind: 'agent', adapterId: id, modelId: 'm', displayName: id, provider: 'mock', executionMethod: 'mock' });
const player = (a: ReturnType<typeof mockAdapter>, timeoutMs = 5000): PlayerRuntime => ({
  kind: 'agent', adapter: a, meta: meta(a.id),
  config: { kind: 'agent', adapterId: a.id, modelId: 'm', timeoutMs, customInstructions: '' },
});
const mk = (w: PlayerRuntime, b: PlayerRuntime, s: Partial<MatchSettings> = {}) => {
  const config: MatchConfig = { players: { white: { kind: 'human' }, black: { kind: 'human' } }, settings: { ...DEFAULT_SETTINGS, moveDelayMs: 0, ...s } };
  return new MatchManager({ id: 'm1', config, players: { white: w, black: b } });
};
const until = async (m: MatchManager, pred: () => boolean, ms = 4000) => {
  const t0 = Date.now();
  while (!pred()) { if (Date.now() - t0 > ms) throw new Error(`timeout; phase=${m.getPhase()}`); await new Promise((r) => setTimeout(r, 5)); }
};
const scripted = (moves: string[]): Script => { let i = 0; return () => JSON.stringify({ move: moves[i++] }); };

describe('MatchManager', () => {
  it('alternates white/black and finishes with checkmate (fool\'s mate)', async () => {
    const w = mockAdapter('w', scripted(['f2f3', 'g2g4']));
    const b = mockAdapter('b', scripted(['e7e5', 'd8h4']));
    const m = mk(player(w), player(b));
    const seen: string[] = [];
    m.subscribe((e) => { if (e.type === 'match.state') seen.push(e.message!); });
    await m.start();
    await until(m, () => m.isTerminal());
    const s = m.getSnapshot();
    expect(s.result).toBe('0-1');
    expect(s.reason).toBe('checkmate');
    expect(s.moves.map((x) => x.color)).toEqual(['white', 'black', 'white', 'black']);
    expect(seen).toEqual(expect.arrayContaining(['INITIALIZING', 'WHITE_THINKING', 'WHITE_MOVE_VALIDATION', 'BLACK_THINKING', 'BLACK_MOVE_VALIDATION', 'FINISHED']));
    const rec = m.getRecord();
    expect(rec.pgn).toContain('1. f3 e5 2. g4 Qh4#');
    expect(rec.events.some((e) => e.type === 'move.played')).toBe(true);
    expect(w.calls[0].legalMovesUci.length).toBe(20);
  });

  it('recovers from illegal moves via correction attempts and counts them', async () => {
    const w = mockAdapter('w', (req) => (req.attempt === 0 ? '{"move":"e2e5"}' : req.attempt === 1 ? 'no json here' : '{"move":"e2e4"}'));
    const b = mockAdapter('b', () => '{"move":"e7e5"}');
    const m = mk(player(w), player(b), { maxMoves: 1 });
    await m.start();
    await until(m, () => m.isTerminal());
    const s = m.getSnapshot();
    expect(s.moves[0]).toMatchObject({ uci: 'e2e4', attempts: 3 });
    expect(s.stats.white).toMatchObject({ illegalMoves: 2, retries: 2 });
    expect(w.calls[1].prompt).toContain('rejected');
    expect(s.reason).toBe('max-moves');
  });

  it('fails the turn after the retry limit, never substituting a move; retry and resign work', async () => {
    let good = false;
    const w = mockAdapter('w', () => (good ? '{"move":"e2e4"}' : '{"move":"zz"}'));
    const b = mockAdapter('b', () => '{"move":"e7e5"}');
    const m = mk(player(w), player(b), { invalidMoveRetryLimit: 1, maxMoves: 1 });
    await m.start();
    await until(m, () => m.getPhase() === 'AWAITING_RETRY');
    expect(m.getSnapshot().moves.length).toBe(0);
    expect(m.getSnapshot().failure).toMatchObject({ color: 'white', kind: 'invalid-move', attempts: 2 });
    good = true;
    expect(m.retryTurn()).toBe(true);
    await until(m, () => m.isTerminal());
    expect(m.getSnapshot().moves[0].uci).toBe('e2e4');

    const w2 = mockAdapter('w2', () => 'junk');
    const m2 = mk(player(w2), player(b), { invalidMoveRetryLimit: 0 });
    await m2.start();
    await until(m2, () => m2.getPhase() === 'AWAITING_RETRY');
    m2.resign();
    expect(m2.getSnapshot()).toMatchObject({ result: '0-1', reason: 'resignation', phase: 'FINISHED' });
  });

  it('times out slow agents, counts it, and lets the user retry', async () => {
    const w = mockAdapter('w', () => new Promise<string>(() => {}));
    const b = mockAdapter('b', () => '{"move":"e7e5"}');
    const m = mk(player(w, 80), player(b));
    await m.start();
    await until(m, () => m.getPhase() === 'AWAITING_RETRY');
    expect(m.getSnapshot().stats.white.timeouts).toBe(1);
    expect(m.getSnapshot().failure?.kind).toBe('timeout');
    expect(w.cancelled.length).toBeGreaterThan(0);
    m.stop();
    expect(m.getPhase()).toBe('STOPPED');
  });

  it('reports adapter errors as turn failure (not a game result)', async () => {
    const w = mockAdapter('w', () => { throw new AgentError('auth', 'Not logged in'); });
    const m = mk(player(w), player(mockAdapter('b', () => '')));
    await m.start();
    await until(m, () => m.getPhase() === 'AWAITING_RETRY');
    expect(m.getSnapshot().stats.white.errors).toBe(1);
    expect(m.getSnapshot().failure?.message).toContain('Not logged in');
    expect(m.getSnapshot().result).toBeUndefined();
  });

  it('pause cancels in-flight work and resume re-requests; stale responses are dropped', async () => {
    let resolveFirst: (s: string) => void = () => {};
    let n = 0;
    const w = mockAdapter('w', () => (n++ === 0 ? new Promise<string>((r) => { resolveFirst = r; }) : '{"move":"e2e4"}'));
    const b = mockAdapter('b', () => '{"move":"e7e5"}');
    const m = mk(player(w), player(b), { maxMoves: 1 });
    await m.start();
    await until(m, () => m.getPhase() === 'WHITE_THINKING' && w.calls.length === 1);
    expect(m.pause()).toBe(true);
    resolveFirst('{"move":"d2d4"}'); // late answer for the cancelled request
    await new Promise((r) => setTimeout(r, 30));
    expect(m.getSnapshot().moves.length).toBe(0);
    expect(m.getPhase()).toBe('PAUSED');
    expect(w.cancelled.length).toBe(1);
    expect(await m.resume()).toBe(true);
    await until(m, () => m.isTerminal());
    expect(m.getSnapshot().moves[0].uci).toBe('e2e4');
    expect(w.calls.length).toBe(2);
  });

  it('stop terminates and keeps a partial record; step mode waits for manual steps', async () => {
    const w = mockAdapter('w', scripted(['e2e4', 'g1f3']));
    const b = mockAdapter('b', scripted(['e7e5']));
    const m = mk(player(w), player(b), { autoContinue: false });
    await m.start();
    await until(m, () => m.getPhase() === 'AWAITING_STEP');
    expect(m.getSnapshot().moves.length).toBe(1);
    m.step();
    await until(m, () => m.getSnapshot().moves.length === 2 && m.getPhase() === 'AWAITING_STEP');
    m.stop();
    expect(m.getRecord()).toMatchObject({ result: '*', reason: 'stopped' });
  });

  it('human player moves are validated by the engine', async () => {
    const b = mockAdapter('b', () => '{"move":"e7e5"}');
    const human: PlayerRuntime = { kind: 'human', meta: { kind: 'human', adapterId: 'human', modelId: 'human', displayName: 'Me', provider: 'You', executionMethod: 'manual' } };
    const m = mk(human, player(b), { maxMoves: 1 });
    await m.start();
    await until(m, () => m.getSnapshot().thinking?.human === true);
    expect(m.submitHumanMove('e2e5').ok).toBe(false);
    expect(m.submitHumanMove('e2e4').ok).toBe(true);
    await until(m, () => m.isTerminal());
    expect(m.getSnapshot().moves.map((x) => x.uci)).toEqual(['e2e4', 'e7e5']);
  });

  it('ends on max duration', async () => {
    const w = mockAdapter('w', scripted(['e2e4']));
    let t = 0;
    const m = new MatchManager({ id: 'x', config: { players: { white: { kind: 'human' }, black: { kind: 'human' } }, settings: { ...DEFAULT_SETTINGS, moveDelayMs: 0, maxMatchDurationMs: 10_000 } }, players: { white: player(w), black: player(mockAdapter('b', () => '')) }, now: () => (t += 6000) });
    await m.start();
    await until(m, () => m.isTerminal());
    expect(m.getSnapshot().reason).toBe('max-duration');
  });
});
