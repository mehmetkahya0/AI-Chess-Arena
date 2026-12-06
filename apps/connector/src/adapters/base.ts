import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ChessGame, STARTING_FEN } from '@arena/chess-engine';
import {
  AgentError,
  buildPrompts,
  parseAgentResponse,
  type AgentMoveResult,
  type AgentRuntimeConfig,
  type AvailabilityResult,
  type ChessAgentAdapter,
  type DetectionResult,
  type MoveRequest,
  type TestResult,
} from '@arena/agent-protocol';
import type { AgentCapabilities, ModelInfo } from '@arena/shared';

let sandboxDir: string | null = null;
/** Empty working directory for CLI agents so they never see (or touch) project files. */
export function sandboxCwd(): string {
  if (!sandboxDir) {
    const root = join(tmpdir(), 'ai-chess-arena');
    mkdirSync(root, { recursive: true });
    sandboxDir = mkdtempSync(join(root, 'cwd-'));
  }
  return sandboxDir;
}

export abstract class AdapterBase implements ChessAgentAdapter {
  abstract readonly id: string;
  abstract readonly name: string;
  abstract readonly provider: string;
  abstract readonly executionMethod: string;
  simulation?: boolean;

  private inflight = new Map<string, AbortController>();
  private memoCache = new Map<string, { at: number; value: unknown }>();

  abstract detect(): Promise<DetectionResult>;
  abstract getCapabilities(): AgentCapabilities;
  abstract listModels(): Promise<ModelInfo[]>;
  abstract checkAvailability(): Promise<AvailabilityResult>;
  protected abstract run(req: MoveRequest, signal: AbortSignal): Promise<AgentMoveResult>;

  protected async memo<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
    const hit = this.memoCache.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
    const value = await fn();
    this.memoCache.set(key, { at: Date.now(), value });
    return value;
  }
  clearMemo() {
    this.memoCache.clear();
  }

  async initialize(config: AgentRuntimeConfig): Promise<void> {
    const caps = this.getCapabilities();
    if (config.thinkingEffort && !caps.reasoningEfforts?.includes(config.thinkingEffort))
      throw new AgentError('unavailable', `${this.name} does not support thinking effort "${config.thinkingEffort}".`);
    const models = await this.listModels();
    if (!models.some((m) => m.id === config.modelId)) throw new AgentError('unavailable', `Model "${config.modelId}" is not available in ${this.name}.`);
  }

  async generateMove(request: MoveRequest, signal: AbortSignal): Promise<AgentMoveResult> {
    const controller = new AbortController();
    this.inflight.set(request.requestId, controller);
    const merged = AbortSignal.any([signal, controller.signal]);
    try {
      return await this.run(request, merged);
    } finally {
      this.inflight.delete(request.requestId);
    }
  }

  async cancel(requestId: string): Promise<void> {
    this.inflight.get(requestId)?.abort();
  }

  async dispose(): Promise<void> {
    for (const c of this.inflight.values()) c.abort();
    this.inflight.clear();
  }

  /** Real execution test: ask for a move from the starting position and require a legal answer. */
  async testModel(config: AgentRuntimeConfig, signal?: AbortSignal): Promise<TestResult> {
    const g = new ChessGame();
    const legal = g.legalMoves();
    const prompts = buildPrompts({
      color: 'white',
      fen: STARTING_FEN,
      historySan: [],
      legalMovesUci: legal.map((m) => m.uci),
      legalMovesSan: legal.map((m) => m.san),
      fromCustomPosition: false,
    });
    const requestId = `test:${this.id}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    const req: MoveRequest = {
      requestId,
      matchId: 'test',
      color: 'white',
      ply: 1,
      attempt: 0,
      fen: STARTING_FEN,
      historySan: [],
      legalMovesUci: legal.map((m) => m.uci),
      legalMovesSan: legal.map((m) => m.san),
      ...prompts,
      config,
    };
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), config.timeoutMs);
    const sig = signal ? AbortSignal.any([signal, ctl.signal]) : ctl.signal;
    const t0 = Date.now();
    try {
      const res = await this.generateMove(req, sig);
      const parsed = parseAgentResponse(res.rawText);
      if (!parsed.ok) return { ok: false, durationMs: Date.now() - t0, detail: `Model answered but not in the required format: ${parsed.reason}` };
      const r = g.resolve(parsed.move);
      if (!r.ok) return { ok: false, durationMs: Date.now() - t0, detail: `Model answered with an illegal opening move: ${r.reason}` };
      return { ok: true, durationMs: Date.now() - t0, detail: `Executed a real request and returned legal move ${r.move.uci}.`, resolvedModel: res.meta?.resolvedModel ? String(res.meta.resolvedModel) : undefined };
    } catch (e) {
      const aborted = sig.aborted;
      return { ok: false, durationMs: Date.now() - t0, detail: aborted ? `Test timed out after ${Math.round(config.timeoutMs / 1000)}s.` : e instanceof Error ? e.message : String(e) };
    } finally {
      clearTimeout(timer);
    }
  }
}

export function classifyProcessFailure(stderr: string, stdout: string): AgentError {
  const text = `${stderr}\n${stdout}`.toLowerCase();
  const tail = (stderr || stdout).trim().split('\n').slice(-3).join(' ').slice(0, 300);
  if (/(not logged in|please run .*login|authentication required|unauthori[sz]ed|401|invalid api key|expired)/.test(text))
    return new AgentError('auth', `Authentication problem: ${tail || 'not logged in'}`);
  return new AgentError('process', `Process failed: ${tail || 'no output'}`);
}
