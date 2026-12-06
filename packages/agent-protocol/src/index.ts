/**
 * Agent protocol: the contract every provider adapter implements, plus the prompt and
 * response-parsing logic that is shared by all providers. The match engine only knows this package.
 */
import type { AdapterInfo, AgentCapabilities, Color, ModelInfo } from '@arena/shared';

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type AgentErrorCode =
  | 'timeout'
  | 'cancelled'
  | 'auth'
  | 'unavailable'
  | 'process'
  | 'output-too-large'
  | 'empty-response'
  | 'unknown';

export class AgentError extends Error {
  constructor(
    public code: AgentErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AgentError';
  }
}

// ---------------------------------------------------------------------------
// Adapter contract
// ---------------------------------------------------------------------------

export interface AgentRuntimeConfig {
  modelId: string;
  thinkingEffort?: string;
  maxOutputTokens?: number;
  timeoutMs: number;
}

export interface MoveRequest {
  requestId: string;
  matchId: string;
  color: Color;
  ply: number;
  attempt: number;
  fen: string;
  historySan: string[];
  legalMovesUci: string[];
  legalMovesSan: string[];
  /** Prompts built by buildPrompts(); adapters send them verbatim. */
  system: string;
  prompt: string;
  config: AgentRuntimeConfig;
}

export interface AgentMoveResult {
  requestId: string;
  /** Raw model text (or structured JSON serialized to text). Parsed by the match engine, never by the adapter. */
  rawText: string;
  durationMs: number;
  meta?: Record<string, string | number>;
}

export interface DetectionResult {
  installed: boolean;
  version?: string;
  authenticated: boolean | 'unknown';
  running?: boolean;
  detail: string;
}

export interface AvailabilityResult {
  status: AdapterInfo['status'];
  detail: string;
}

export interface TestResult {
  ok: boolean;
  durationMs: number;
  detail: string;
  resolvedModel?: string;
}

export interface ChessAgentAdapter {
  readonly id: string;
  readonly name: string;
  readonly provider: string;
  readonly executionMethod: string;
  readonly simulation?: boolean;

  detect(): Promise<DetectionResult>;
  getCapabilities(): AgentCapabilities;
  listModels(): Promise<ModelInfo[]>;
  /** Cheap check (no inference): can this adapter be used right now? */
  checkAvailability(): Promise<AvailabilityResult>;
  /** Validate a player's config before a match (throws AgentError on problems). */
  initialize(config: AgentRuntimeConfig): Promise<void>;
  /** Executes a real, minimal request to prove that the model can answer. */
  testModel(config: AgentRuntimeConfig, signal?: AbortSignal): Promise<TestResult>;
  generateMove(request: MoveRequest, signal: AbortSignal): Promise<AgentMoveResult>;
  /** Abort a specific in-flight request (kills the process / aborts the HTTP request). */
  cancel(requestId: string): Promise<void>;
  dispose(): Promise<void>;
}

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

export const SYSTEM_PROMPT =
  'You are a chess engine playing one game of chess. Do not use tools or read files. ' +
  'Reply with a single JSON object and nothing else: {"move":"<UCI move, e.g. e2e4>","explanation":"<one short sentence>"}. ' +
  'The move must be one of the legal moves provided.';

export interface PromptInput {
  color: Color;
  fen: string;
  historySan: string[];
  legalMovesUci: string[];
  legalMovesSan: string[];
  customInstructions?: string;
  correction?: { previousResponse: string; reason: string };
  fromCustomPosition: boolean;
}

function formatHistory(sans: string[]): string {
  if (sans.length === 0) return '(no moves yet)';
  const parts: string[] = [];
  for (let i = 0; i < sans.length; i += 2) {
    parts.push(`${i / 2 + 1}. ${sans[i]}${sans[i + 1] ? ' ' + sans[i + 1] : ''}`);
  }
  return parts.join(' ');
}

export function buildPrompts(input: PromptInput): { system: string; prompt: string } {
  const lines: string[] = [];
  lines.push(`You are playing ${input.color === 'white' ? 'White' : 'Black'}. It is your turn.`);
  lines.push(`Current position (FEN): ${input.fen}`);
  if (input.fromCustomPosition) lines.push('The game started from a custom position, so the move list below is incomplete.');
  lines.push(`Moves so far (SAN): ${formatHistory(input.historySan)}`);
  lines.push(`Legal moves (UCI): ${input.legalMovesUci.join(' ')}`);
  lines.push(`Legal moves (SAN): ${input.legalMovesSan.join(' ')}`);
  if (input.customInstructions?.trim()) lines.push(`Additional instructions from the user: ${input.customInstructions.trim()}`);
  if (input.correction) {
    lines.push(
      `Your previous reply was rejected: ${input.correction.reason}`,
      `Previous reply (truncated): ${input.correction.previousResponse.slice(0, 300)}`,
      'Choose a different move from the legal move list.',
    );
  }
  lines.push('Respond with JSON only: {"move":"<one legal move in UCI>","explanation":"<one short sentence>"}');
  return { system: SYSTEM_PROMPT, prompt: lines.join('\n') };
}

/** JSON schema handed to providers that support structured output. */
export const MOVE_JSON_SCHEMA = {
  type: 'object',
  properties: { move: { type: 'string' }, explanation: { type: 'string' } },
  required: ['move'],
  additionalProperties: false,
} as const;

// ---------------------------------------------------------------------------
// Response parsing
// ---------------------------------------------------------------------------

export type ParsedResponse =
  | { ok: true; move: string; explanation?: string }
  | { ok: false; reason: string };

function firstJsonObjects(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = -1;
  let inStr = false;
  let esc = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}' && depth > 0) {
      depth--;
      if (depth === 0 && start >= 0) {
        out.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return out;
}

/**
 * Extracts {"move": "...", "explanation": "..."} from raw model text.
 * Accepts JSON anywhere in the text (fences / preamble tolerated). If there is no JSON at all, accepts
 * the reply only when the whole reply is a single move token. Never "finds" a move inside prose.
 */
export function parseAgentResponse(raw: string): ParsedResponse {
  const text = (raw ?? '').trim();
  if (!text) return { ok: false, reason: 'The response was empty.' };
  for (const candidate of firstJsonObjects(text)) {
    try {
      const obj = JSON.parse(candidate) as Record<string, unknown>;
      if (typeof obj.move === 'string' && obj.move.trim()) {
        const explanation = typeof obj.explanation === 'string' ? obj.explanation.trim().slice(0, 500) : undefined;
        return { ok: true, move: obj.move.trim(), explanation: explanation || undefined };
      }
    } catch {
      /* try next candidate */
    }
  }
  const bare = text.replace(/^`+|`+$/g, '').trim();
  if (/^[A-Za-z0-9=+#\-]{2,8}$/.test(bare)) return { ok: true, move: bare };
  return { ok: false, reason: 'The response did not contain a JSON object with a "move" field.' };
}
