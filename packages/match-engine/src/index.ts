/**
 * MatchManager: owns ONE match. It is the single source of truth for the position, turn, retries and
 * termination. Browsers only receive events/snapshots; they can never mutate the game directly.
 *
 * Lifecycle: IDLE -> INITIALIZING -> WHITE_THINKING -> WHITE_MOVE_VALIDATION -> BLACK_THINKING ->
 * BLACK_MOVE_VALIDATION -> ... -> FINISHED | STOPPED  (plus PAUSED, AWAITING_STEP, AWAITING_RETRY).
 */
import { ChessGame, STARTING_FEN } from '@arena/chess-engine';
import {
  AgentError,
  buildPrompts,
  parseAgentResponse,
  type ChessAgentAdapter,
  type MoveRequest,
} from '@arena/agent-protocol';
import {
  type AgentPlayerConfig,
  type Color,
  type EndReason,
  type GameResult,
  type MatchConfig,
  type MatchEvent,
  type MatchEventType,
  type MatchPhase,
  type MatchRecord,
  type MatchSnapshot,
  type MoveRecord,
  type PlayerMeta,
  type PlayerStats,
  type TurnFailure,
} from '@arena/shared';

export type PlayerRuntime =
  | { kind: 'agent'; adapter: ChessAgentAdapter; config: AgentPlayerConfig; meta: PlayerMeta }
  | { kind: 'human'; meta: PlayerMeta };

export interface MatchManagerOptions {
  id: string;
  config: MatchConfig;
  players: { white: PlayerRuntime; black: PlayerRuntime };
  simulation?: boolean;
  now?: () => number;
}

export type MatchListener = (event: MatchEvent, snapshot: MatchSnapshot) => void;

type Intent = 'pause' | 'stop' | 'resign' | 'timeout' | null;
type TurnOutcome = 'played' | 'failed' | 'aborted';

const MAX_EVENTS = 5000;
const MAX_RAW = 4000;
const emptyStats = (): PlayerStats => ({ moves: 0, totalThinkingMs: 0, illegalMoves: 0, retries: 0, timeouts: 0, errors: 0 });
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '…' : s);

export class MatchManager {
  readonly id: string;
  private cfg: MatchConfig;
  private players: { white: PlayerRuntime; black: PlayerRuntime };
  private game: ChessGame;
  private now: () => number;
  private simulation: boolean;

  private phase: MatchPhase = 'IDLE';
  private phaseBeforePause: MatchPhase = 'IDLE';
  private moves: MoveRecord[] = [];
  private events: MatchEvent[] = [];
  private seq = 0;
  private stats = { white: emptyStats(), black: emptyStats() };
  private listeners = new Set<MatchListener>();

  private startedAt?: number;
  private endedAt?: number;
  private pausedAt?: number;
  private pausedTotal = 0;
  private result?: GameResult;
  private reason?: EndReason;
  private failure?: TurnFailure;
  private thinking?: MatchSnapshot['thinking'];

  private active: { requestId: string; color: Color; controller: AbortController; humanResolve?: (m: string | null) => void } | null = null;
  private intent: Intent = null;
  private nonce = 0;
  private loopPromise: Promise<void> | null = null;
  private needStep = false;
  private stepGranted = false;

  constructor(opts: MatchManagerOptions) {
    this.id = opts.id;
    this.cfg = opts.config;
    this.players = opts.players;
    this.now = opts.now ?? Date.now;
    this.simulation = !!opts.simulation;
    this.game = new ChessGame(opts.config.settings.startingFen);
  }

  // ------------------------------------------------------------------ public API

  subscribe(fn: MatchListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  getPhase(): MatchPhase {
    return this.phase;
  }

  isTerminal(): boolean {
    return this.phase === 'FINISHED' || this.phase === 'STOPPED';
  }

  getEvents(): MatchEvent[] {
    return this.events.slice();
  }

  async start(): Promise<void> {
    if (this.phase !== 'IDLE') throw new Error(`Match already ${this.phase}`);
    this.startedAt = this.now();
    this.setPhase('INITIALIZING');
    this.emit('match.started', {
      message: 'Match started',
      data: { white: this.players.white.meta.displayName, black: this.players.black.meta.displayName, simulation: this.simulation },
    });
    for (const color of ['white', 'black'] as const) {
      const p = this.players[color];
      if (p.kind !== 'agent') continue;
      try {
        await p.adapter.initialize({
          modelId: p.config.modelId,
          thinkingEffort: p.config.thinkingEffort,
          maxOutputTokens: p.config.maxOutputTokens,
          timeoutMs: p.config.timeoutMs,
        });
      } catch (e) {
        this.emit('agent.error', { color, agentId: p.meta.adapterId, message: `Initialization failed: ${errMsg(e)}` });
        this.finish('*', 'initialization-failed');
        return;
      }
    }
    this.kick();
  }

  pause(message = 'Paused by user'): boolean {
    if (!['WHITE_THINKING', 'BLACK_THINKING', 'WHITE_MOVE_VALIDATION', 'BLACK_MOVE_VALIDATION', 'AWAITING_STEP'].includes(this.phase)) return false;
    this.phaseBeforePause = this.phase;
    this.intent = 'pause';
    this.abortActive();
    this.pausedAt = this.now();
    this.thinking = undefined;
    this.setPhase('PAUSED');
    this.emit('match.paused', { message });
    return true;
  }

  async resume(): Promise<boolean> {
    if (this.phase !== 'PAUSED') return false;
    await this.loopPromise; // make sure the previous loop has fully exited
    if (this.phase !== 'PAUSED') return false;
    if (this.pausedAt) this.pausedTotal += this.now() - this.pausedAt;
    this.pausedAt = undefined;
    this.intent = null;
    this.setPhase(this.phaseBeforePause === 'AWAITING_STEP' ? 'AWAITING_STEP' : 'INITIALIZING'); // loop sets the real phase
    this.emit('match.resumed', { message: 'Resumed' });
    this.kick();
    return true;
  }

  /** Manual "next move" when autoContinue is off. */
  step(): boolean {
    if (this.phase !== 'AWAITING_STEP') return false;
    this.stepGranted = true;
    this.kick();
    return true;
  }

  /** Re-run the current turn after a failure. */
  retryTurn(): boolean {
    if (this.phase !== 'AWAITING_RETRY') return false;
    const f = this.failure;
    this.failure = undefined;
    this.emit('turn.retry', { color: f?.color, message: 'Manual retry requested' });
    this.kick();
    return true;
  }

  resign(color?: Color): boolean {
    if (this.isTerminal() || this.phase === 'IDLE') return false;
    const who = color ?? this.failure?.color ?? this.game.turn();
    this.intent = 'resign';
    this.abortActive();
    this.finish(who === 'white' ? '0-1' : '1-0', 'resignation');
    return true;
  }

  stop(message = 'Stopped by user'): boolean {
    if (this.isTerminal() || this.phase === 'IDLE') return false;
    this.intent = 'stop';
    this.abortActive();
    if (this.pausedAt) this.pausedTotal += this.now() - this.pausedAt;
    this.endedAt = this.now();
    this.result = '*';
    this.reason = 'stopped';
    this.thinking = undefined;
    this.failure = undefined;
    this.setPhase('STOPPED');
    this.emit('match.stopped', { message });
    return true;
  }

  /** A human player submits a move (UCI or SAN). */
  submitHumanMove(move: string): { ok: boolean; error?: string } {
    const a = this.active;
    if (!a?.humanResolve) return { ok: false, error: 'It is not a human player’s turn.' };
    const r = this.game.resolve(move);
    if (!r.ok) {
      this.emit('move.validation_failed', { color: a.color, message: r.reason, data: { proposed: clip(move, 40), human: true } });
      return { ok: false, error: r.reason };
    }
    a.humanResolve(r.move.uci);
    return { ok: true };
  }

  getSnapshot(): MatchSnapshot {
    return {
      matchId: this.id,
      phase: this.phase,
      fen: this.game.fen(),
      startingFen: this.game.startingFen,
      turn: this.game.turn(),
      ply: this.game.ply(),
      moves: this.moves,
      lastMove: this.game.lastMove(),
      inCheck: this.game.isCheck(),
      thinking: this.thinking,
      failure: this.failure,
      result: this.result,
      reason: this.reason,
      players: { white: this.players.white.meta, black: this.players.black.meta },
      settings: this.cfg.settings,
      stats: this.stats,
      simulation: this.simulation,
      startedAt: this.startedAt,
    };
  }

  getRecord(): MatchRecord {
    const meta = this.players;
    const label = (m: PlayerMeta) => (m.thinkingEffort ? `${m.displayName} (${m.thinkingEffort})` : m.displayName);
    return {
      id: this.id,
      version: 1,
      startedAt: this.startedAt ?? this.now(),
      endedAt: this.endedAt ?? this.now(),
      startingFen: this.game.startingFen,
      result: this.result ?? '*',
      reason: this.reason ?? 'stopped',
      players: { white: meta.white.meta, black: meta.black.meta },
      config: this.cfg,
      moves: this.moves,
      pgn: this.game.pgn({ White: label(meta.white.meta), Black: label(meta.black.meta) }, this.result ?? '*'),
      stats: this.stats,
      events: this.events,
      simulation: this.simulation,
    };
  }

  // ------------------------------------------------------------------ internals

  private setPhase(p: MatchPhase) {
    if (this.phase === p) return;
    this.phase = p;
    this.emit('match.state', { message: p });
  }

  private emit(type: MatchEventType, extra: Partial<Omit<MatchEvent, 'seq' | 'type' | 'matchId' | 'ts' | 'ply'>> = {}) {
    const event: MatchEvent = {
      seq: ++this.seq,
      type,
      matchId: this.id,
      ts: this.now(),
      ply: this.game.ply() + 1,
      ...extra,
    };
    this.events.push(event);
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
    const snap = this.getSnapshot();
    for (const l of this.listeners) {
      try {
        l(event, snap);
      } catch {
        /* a broken listener must never corrupt the match */
      }
    }
  }

  private abortActive() {
    const a = this.active;
    if (!a) return;
    a.controller.abort();
    a.humanResolve?.(null);
    const p = this.players[a.color];
    if (p.kind === 'agent') void p.adapter.cancel(a.requestId).catch(() => {});
  }

  private kick() {
    if (this.loopPromise) return; // never two loops for one match
    this.loopPromise = this.loop()
      .catch((e) => {
        this.emit('agent.error', { message: `Internal error: ${errMsg(e)}` });
        this.finish('*', 'stopped');
      })
      .finally(() => {
        this.loopPromise = null;
      });
  }

  private finish(result: GameResult, reason: EndReason) {
    if (this.isTerminal()) return;
    this.abortActive();
    if (this.pausedAt) this.pausedTotal += this.now() - this.pausedAt;
    this.endedAt = this.now();
    this.result = result;
    this.reason = reason;
    this.thinking = undefined;
    this.failure = undefined;
    this.setPhase('FINISHED');
    this.emit('match.finished', { message: `${result} (${reason})`, data: { result, reason } });
  }

  private halted() {
    return this.intent === 'pause' || this.intent === 'stop' || this.intent === 'resign' || this.isTerminal() || this.phase === 'PAUSED';
  }

  private async loop(): Promise<void> {
    const s = this.cfg.settings;
    while (!this.halted()) {
      const outcome = this.game.outcome({ autoClaimDraws: s.autoClaimDraws });
      if (outcome) return this.finish(outcome.result, outcome.reason);
      if (this.game.ply() >= s.maxMoves * 2) return this.finish('1/2-1/2', 'max-moves');
      const elapsed = this.now() - (this.startedAt ?? this.now()) - this.pausedTotal;
      if (elapsed > s.maxMatchDurationMs) return this.finish('1/2-1/2', 'max-duration');

      if (this.needStep && !this.stepGranted) {
        this.setPhase('AWAITING_STEP');
        return;
      }
      this.stepGranted = false;
      this.needStep = false;

      const color = this.game.turn();
      const player = this.players[color];
      const res = player.kind === 'human' ? await this.humanTurn(color) : await this.agentTurn(color, player);
      if (res === 'aborted' || this.halted()) return;
      if (res === 'failed') {
        this.setPhase('AWAITING_RETRY');
        return;
      }
      if (!s.autoContinue && player.kind === 'agent') this.needStep = true;
      if (s.moveDelayMs > 0 && !this.game.outcome({ autoClaimDraws: s.autoClaimDraws })) await this.sleep(s.moveDelayMs);
    }
  }

  private sleep(ms: number) {
    return new Promise<void>((r) => setTimeout(r, ms));
  }

  private recordMove(color: Color, uci: string, durationMs: number, attempts: number, explanation?: string, raw?: string) {
    const r = this.game.play(uci);
    if (!r.ok) throw new Error(`Engine rejected a pre-validated move: ${uci}`);
    const rec: MoveRecord = {
      ply: this.game.ply(),
      color,
      uci: r.move.uci,
      san: r.move.san,
      fenAfter: this.game.fen(),
      durationMs,
      attempts,
      explanation,
      rawResponse: raw ? clip(raw, MAX_RAW) : undefined,
      ts: this.now(),
    };
    this.moves = [...this.moves, rec];
    this.stats[color].moves++;
    this.thinking = undefined;
    this.emit('move.played', {
      color,
      agentId: this.players[color].meta.adapterId,
      durationMs,
      message: `${r.move.san} (${r.move.uci})`,
      data: { uci: r.move.uci, san: r.move.san, attempts, explanation, ply: rec.ply },
    });
    return rec;
  }

  private async humanTurn(color: Color): Promise<TurnOutcome> {
    const t0 = this.now();
    this.thinking = { color, since: t0, attempt: 0, human: true };
    this.setPhase(color === 'white' ? 'WHITE_THINKING' : 'BLACK_THINKING');
    this.emit('human.turn', { color, message: `Waiting for ${color}'s move` });
    const requestId = `${this.id}:h${++this.nonce}`;
    const controller = new AbortController();
    const move = await new Promise<string | null>((resolve) => {
      this.active = { requestId, color, controller, humanResolve: resolve };
    });
    this.active = null;
    if (move === null || this.halted()) return 'aborted';
    this.recordMove(color, move, this.now() - t0, 1);
    return 'played';
  }

  private async agentTurn(color: Color, player: Extract<PlayerRuntime, { kind: 'agent' }>): Promise<TurnOutcome> {
    const limit = this.cfg.settings.invalidMoveRetryLimit;
    const fromCustom = this.game.startingFen !== STARTING_FEN;
    const turnStart = this.now();
    let correction: { previousResponse: string; reason: string } | undefined;
    let lastRaw = '';
    let lastReason = '';
    const agentId = player.meta.adapterId;

    for (let attempt = 0; attempt <= limit; attempt++) {
      const legal = this.game.legalMoves();
      const requestId = `${this.id}:${this.game.ply() + 1}:${attempt}:${++this.nonce}`;
      const prompts = buildPrompts({
        color,
        fen: this.game.fen(),
        historySan: this.game.historySan(),
        legalMovesUci: legal.map((m) => m.uci),
        legalMovesSan: legal.map((m) => m.san),
        customInstructions: player.config.customInstructions,
        correction,
        fromCustomPosition: fromCustom,
      });
      const request: MoveRequest = {
        requestId,
        matchId: this.id,
        color,
        ply: this.game.ply() + 1,
        attempt,
        fen: this.game.fen(),
        historySan: this.game.historySan(),
        legalMovesUci: legal.map((m) => m.uci),
        legalMovesSan: legal.map((m) => m.san),
        system: prompts.system,
        prompt: prompts.prompt,
        config: {
          modelId: player.config.modelId,
          thinkingEffort: player.config.thinkingEffort,
          maxOutputTokens: player.config.maxOutputTokens,
          timeoutMs: player.config.timeoutMs,
        },
      };

      const controller = new AbortController();
      this.active = { requestId, color, controller };
      const t0 = this.now();
      this.thinking = { color, since: t0, attempt, human: false };
      this.setPhase(color === 'white' ? 'WHITE_THINKING' : 'BLACK_THINKING');
      this.emit('agent.thinking', { color, agentId, message: attempt ? `Correction attempt ${attempt}` : 'Thinking', data: { attempt, requestId } });

      const timer = setTimeout(() => {
        if (this.active?.requestId === requestId) {
          this.intent = 'timeout';
          this.abortActive();
        }
      }, player.config.timeoutMs);

      let raw: string | undefined;
      let error: unknown;
      try {
        const res = await player.adapter.generateMove(request, controller.signal);
        raw = res.rawText;
      } catch (e) {
        error = e;
      } finally {
        clearTimeout(timer);
      }
      const duration = this.now() - t0;
      this.stats[color].totalThinkingMs += duration;

      const timedOut = this.intent === 'timeout' && this.active?.requestId === requestId;
      if (timedOut) this.intent = null;
      const stale = this.active?.requestId !== requestId;
      const aborted = controller.signal.aborted && !timedOut;
      if (stale || aborted || this.halted()) {
        if (raw !== undefined && !this.isTerminal() && this.phase !== 'PAUSED') {
          this.emit('agent.stale_response', { color, agentId, message: 'Discarded a response for a cancelled request', data: { requestId } });
        }
        if (this.active?.requestId === requestId) this.active = null;
        return 'aborted';
      }
      this.active = null;

      if (timedOut || (error instanceof AgentError && error.code === 'timeout')) {
        this.stats[color].timeouts++;
        this.emit('agent.timeout', { color, agentId, durationMs: duration, message: `No answer within ${Math.round(player.config.timeoutMs / 1000)}s` });
        return this.failTurn(color, 'timeout', `${player.meta.displayName} did not answer within ${Math.round(player.config.timeoutMs / 1000)}s.`, attempt + 1);
      }
      if (error !== undefined) {
        this.stats[color].errors++;
        this.emit('agent.error', { color, agentId, durationMs: duration, message: errMsg(error), data: { code: error instanceof AgentError ? error.code : 'unknown' } });
        return this.failTurn(color, 'error', errMsg(error), attempt + 1);
      }

      lastRaw = raw ?? '';
      this.emit('agent.response_received', { color, agentId, durationMs: duration, message: 'Response received', data: { raw: clip(lastRaw, 500), attempt } });
      this.setPhase(color === 'white' ? 'WHITE_MOVE_VALIDATION' : 'BLACK_MOVE_VALIDATION');
      this.emit('move.validation_started', { color, agentId });

      const parsed = parseAgentResponse(lastRaw);
      let reason: string | undefined;
      if (!parsed.ok) reason = parsed.reason;
      else {
        const r = this.game.resolve(parsed.move);
        if (r.ok) {
          const total = this.now() - turnStart;
          this.recordMove(color, r.move.uci, total, attempt + 1, parsed.explanation, lastRaw);
          return 'played';
        }
        reason = r.reason;
      }

      lastReason = reason;
      this.stats[color].illegalMoves++;
      this.emit('move.validation_failed', { color, agentId, message: reason, data: { raw: clip(lastRaw, 300), attempt } });
      if (attempt < limit) {
        this.stats[color].retries++;
        correction = { previousResponse: lastRaw, reason };
        this.emit('turn.retry', { color, agentId, message: `Requesting correction (${attempt + 1}/${limit})`, data: { reason } });
      }
    }
    return this.failTurn(color, 'invalid-move', `${player.meta.displayName} failed to produce a legal move after ${limit + 1} attempt(s). Last problem: ${lastReason}`, limit + 1);
  }

  private failTurn(color: Color, kind: TurnFailure['kind'], message: string, attempts: number): TurnOutcome {
    this.thinking = undefined;
    this.failure = { color, kind, message, attempts };
    this.emit('turn.failed', { color, agentId: this.players[color].meta.adapterId, message, data: { kind, attempts } });
    return 'failed';
  }
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

