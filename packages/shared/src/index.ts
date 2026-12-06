/**
 * Shared types and wire-protocol schemas used by the connector and the browser app.
 * Everything that crosses the WebSocket boundary is validated with the zod schemas below.
 */
import { z } from 'zod';

export type Color = 'white' | 'black';
export const otherColor = (c: Color): Color => (c === 'white' ? 'black' : 'white');

// ---------------------------------------------------------------------------
// Adapters / models
// ---------------------------------------------------------------------------

export type AdapterStatus =
  | 'ready' // installed, usable (models still need a verified test run)
  | 'not-installed'
  | 'not-authenticated'
  | 'not-running'
  | 'unsupported' // no officially supported integration exists
  | 'error';

export type Verification = 'unverified' | 'verified' | 'failed' | 'unavailable';

export interface ModelCapabilities {
  structuredOutput?: boolean;
  cancellation?: boolean;
  reasoningControls?: boolean;
}

export interface ModelInfo {
  id: string;
  displayName: string;
  provider: string;
  adapterId: string;
  executionMethod: string;
  /** The tool/runtime is present and the model is listed. NOT proof that it can execute. */
  available: boolean;
  /** Result of a real test request. Only `verified` models may be used in a match. */
  verification: Verification;
  verificationDetail?: string;
  capabilities: ModelCapabilities;
  /** Extra facts surfaced to the user (parameter size, quantization, resolved model id...). */
  details?: Record<string, string>;
  simulation?: boolean;
}

export interface AgentCapabilities {
  /** Supported reasoning-effort values; undefined = control not supported by this adapter. */
  reasoningEfforts?: string[];
  maxOutputTokens: boolean;
  structuredOutput: boolean;
  cancellation: boolean;
}

export interface AdapterInfo {
  id: string;
  name: string;
  provider: string;
  executionMethod: string;
  status: AdapterStatus;
  installed: boolean;
  authenticated: boolean | 'unknown';
  version?: string;
  /** Human-readable explanation of the status (what was checked, why it is unavailable). */
  detail: string;
  capabilities: AgentCapabilities;
  models: ModelInfo[];
  simulation?: boolean;
}

// ---------------------------------------------------------------------------
// Match configuration
// ---------------------------------------------------------------------------

export interface AgentPlayerConfig {
  kind: 'agent';
  adapterId: string;
  modelId: string;
  thinkingEffort?: string;
  maxOutputTokens?: number;
  timeoutMs: number;
  customInstructions: string;
}
export interface HumanPlayerConfig {
  kind: 'human';
  name?: string;
}
export type PlayerConfig = AgentPlayerConfig | HumanPlayerConfig;

export interface MatchSettings {
  startingFen?: string;
  /** Full moves (each side) before the game is adjudicated as a draw. */
  maxMoves: number;
  maxMatchDurationMs: number;
  /** Correction attempts after an illegal/unparseable answer. */
  invalidMoveRetryLimit: number;
  /** false = pause after every move and wait for a manual "next move". */
  autoContinue: boolean;
  /** Automatically end the game on threefold repetition and the 50-move rule. */
  autoClaimDraws: boolean;
  /** Cosmetic pause between moves so the game is watchable. */
  moveDelayMs: number;
}

export interface MatchConfig {
  players: { white: PlayerConfig; black: PlayerConfig };
  settings: MatchSettings;
}

export const DEFAULT_SETTINGS: MatchSettings = {
  maxMoves: 150,
  maxMatchDurationMs: 60 * 60 * 1000,
  invalidMoveRetryLimit: 2,
  autoContinue: true,
  autoClaimDraws: true,
  moveDelayMs: 400,
};

export const DEFAULT_AGENT_TIMEOUT_MS = 120_000;

// ---------------------------------------------------------------------------
// Match state, events, records
// ---------------------------------------------------------------------------

export type MatchPhase =
  | 'IDLE'
  | 'INITIALIZING'
  | 'WHITE_THINKING'
  | 'WHITE_MOVE_VALIDATION'
  | 'BLACK_THINKING'
  | 'BLACK_MOVE_VALIDATION'
  | 'AWAITING_STEP'
  | 'AWAITING_RETRY'
  | 'PAUSED'
  | 'FINISHED'
  | 'STOPPED';

export type GameResult = '1-0' | '0-1' | '1/2-1/2' | '*';
export type EndReason =
  | 'checkmate'
  | 'stalemate'
  | 'threefold-repetition'
  | 'fifty-move-rule'
  | 'seventy-five-move-rule'
  | 'insufficient-material'
  | 'resignation'
  | 'max-moves'
  | 'max-duration'
  | 'stopped'
  | 'initialization-failed';

export interface PlayerMeta {
  kind: 'agent' | 'human';
  adapterId: string;
  modelId: string;
  displayName: string;
  provider: string;
  executionMethod: string;
  thinkingEffort?: string;
  simulation?: boolean;
}

export interface PlayerStats {
  moves: number;
  totalThinkingMs: number;
  illegalMoves: number;
  retries: number;
  timeouts: number;
  errors: number;
}

export interface MoveRecord {
  ply: number; // 1-based
  color: Color;
  uci: string;
  san: string;
  fenAfter: string;
  durationMs: number;
  attempts: number;
  explanation?: string;
  rawResponse?: string;
  ts: number;
}

export type MatchEventType =
  | 'match.created'
  | 'match.started'
  | 'match.state'
  | 'match.paused'
  | 'match.resumed'
  | 'match.stopped'
  | 'match.finished'
  | 'agent.thinking'
  | 'agent.response_received'
  | 'agent.timeout'
  | 'agent.error'
  | 'agent.stale_response'
  | 'human.turn'
  | 'move.validation_started'
  | 'move.validation_failed'
  | 'move.played'
  | 'turn.retry'
  | 'turn.failed';

export interface MatchEvent {
  seq: number;
  type: MatchEventType;
  matchId: string;
  ts: number;
  /** 1-based index of the half-move being decided / played. */
  ply: number;
  color?: Color;
  agentId?: string;
  durationMs?: number;
  message?: string;
  data?: Record<string, unknown>;
}

export interface TurnFailure {
  color: Color;
  kind: 'timeout' | 'error' | 'invalid-move';
  message: string;
  attempts: number;
}

export interface MatchSnapshot {
  matchId: string;
  phase: MatchPhase;
  fen: string;
  startingFen: string;
  turn: Color;
  ply: number;
  moves: MoveRecord[];
  lastMove?: { from: string; to: string };
  inCheck: boolean;
  thinking?: { color: Color; since: number; attempt: number; human: boolean };
  failure?: TurnFailure;
  result?: GameResult;
  reason?: EndReason;
  players: { white: PlayerMeta; black: PlayerMeta };
  settings: MatchSettings;
  stats: { white: PlayerStats; black: PlayerStats };
  simulation: boolean;
  startedAt?: number;
}

export interface MatchRecord {
  id: string;
  version: 1;
  startedAt: number;
  endedAt: number;
  startingFen: string;
  result: GameResult;
  reason: EndReason;
  players: { white: PlayerMeta; black: PlayerMeta };
  config: MatchConfig;
  moves: MoveRecord[];
  pgn: string;
  stats: { white: PlayerStats; black: PlayerStats };
  events: MatchEvent[];
  simulation: boolean;
}

// ---------------------------------------------------------------------------
// Wire protocol (browser <-> connector). Strictly validated on the connector.
// ---------------------------------------------------------------------------

const id = z.string().min(1).max(64);
const adapterId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/);
/** Model ids are matched against the discovered list as well; the pattern blocks shell metacharacters outright. */
export const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:\-/@#]{0,127}$/;
const modelId = z.string().regex(MODEL_ID_PATTERN);

export const agentPlayerSchema = z
  .object({
    kind: z.literal('agent'),
    adapterId,
    modelId,
    thinkingEffort: z.string().regex(/^[a-z]{1,16}$/).optional(),
    maxOutputTokens: z.number().int().min(64).max(65536).optional(),
    timeoutMs: z.number().int().min(1000).max(30 * 60 * 1000),
    customInstructions: z.string().max(2000),
  })
  .strict();
export const humanPlayerSchema = z
  .object({ kind: z.literal('human'), name: z.string().max(40).optional() })
  .strict();
export const playerSchema = z.discriminatedUnion('kind', [agentPlayerSchema, humanPlayerSchema]);

export const settingsSchema = z
  .object({
    startingFen: z.string().max(100).optional(),
    maxMoves: z.number().int().min(1).max(500),
    maxMatchDurationMs: z.number().int().min(10_000).max(24 * 3600 * 1000),
    invalidMoveRetryLimit: z.number().int().min(0).max(10),
    autoContinue: z.boolean(),
    autoClaimDraws: z.boolean(),
    moveDelayMs: z.number().int().min(0).max(10_000),
  })
  .strict();

export const matchConfigSchema = z
  .object({ players: z.object({ white: playerSchema, black: playerSchema }).strict(), settings: settingsSchema })
  .strict();

const base = { id };
export const clientMessageSchema = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('auth'), token: z.string().min(16).max(256) }).strict(),
  z.object({ ...base, type: z.literal('agents.list') }).strict(),
  z.object({ ...base, type: z.literal('agents.refresh') }).strict(),
  z
    .object({
      ...base,
      type: z.literal('agents.test'),
      adapterId,
      modelId,
      thinkingEffort: z.string().regex(/^[a-z]{1,16}$/).optional(),
    })
    .strict(),
  z.object({ ...base, type: z.literal('match.start'), config: matchConfigSchema }).strict(),
  z.object({ ...base, type: z.literal('match.pause') }).strict(),
  z.object({ ...base, type: z.literal('match.resume') }).strict(),
  z.object({ ...base, type: z.literal('match.stop') }).strict(),
  z.object({ ...base, type: z.literal('match.resign'), color: z.enum(['white', 'black']).optional() }).strict(),
  z.object({ ...base, type: z.literal('match.retry') }).strict(),
  z.object({ ...base, type: z.literal('match.step') }).strict(),
  z.object({ ...base, type: z.literal('match.humanMove'), move: z.string().min(2).max(10) }).strict(),
  z.object({ ...base, type: z.literal('match.current') }).strict(),
  z.object({ ...base, type: z.literal('match.ack'), matchId: id }).strict(),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;

export type ServerMessage =
  | { type: 'response'; id: string; ok: true; data?: unknown }
  | { type: 'response'; id: string; ok: false; error: string; code?: string }
  | { type: 'event'; event: MatchEvent }
  | { type: 'snapshot'; snapshot: MatchSnapshot }
  | { type: 'agents'; agents: AdapterInfo[] }
  | { type: 'connector'; info: ConnectorInfo };

export interface ConnectorInfo {
  name: 'ai-chess-arena-connector';
  version: string;
  simulation: boolean;
  startedAt: number;
  /** Changes every time the connector restarts; lets the UI detect restarts. */
  instanceId: string;
}

export interface PairResponse {
  token: string;
  connector: ConnectorInfo;
}

export const MAX_WS_MESSAGE_BYTES = 64 * 1024;
export const DEFAULT_CONNECTOR_PORT = 8787;
