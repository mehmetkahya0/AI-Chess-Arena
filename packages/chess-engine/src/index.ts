/**
 * Authoritative chess rules layer. Thin, strict wrapper around chess.js.
 *
 * Move resolution is deliberately strict: a proposed move must match exactly one legal move,
 * either as UCI ("e2e4", "e7e8q") or as SAN ("Nf3", "O-O", "exd5"). Nothing is ever guessed or
 * auto-corrected (e.g. a promotion without a piece letter is rejected, not turned into a queen).
 */
import { Chess, type Move } from 'chess.js';

export type Color = 'white' | 'black';
export type GameResult = '1-0' | '0-1' | '1/2-1/2' | '*';
export type DrawOrWinReason =
  | 'checkmate'
  | 'stalemate'
  | 'threefold-repetition'
  | 'fifty-move-rule'
  | 'seventy-five-move-rule'
  | 'insufficient-material';

export interface GameOutcome {
  result: GameResult;
  reason: DrawOrWinReason;
  winner?: Color;
}

export interface LegalMove {
  uci: string;
  san: string;
  from: string;
  to: string;
  promotion?: string;
}

export type ResolveResult =
  | { ok: true; move: LegalMove }
  | { ok: false; code: 'empty' | 'unrecognized' | 'illegal' | 'ambiguous' | 'missing-promotion'; reason: string };

export const STARTING_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const UCI_RE = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;

const toLegal = (m: Move): LegalMove => ({
  uci: m.from + m.to + (m.promotion ?? ''),
  san: m.san,
  from: m.from,
  to: m.to,
  promotion: m.promotion,
});

const normalizeSan = (s: string) =>
  s
    .trim()
    .replace(/0/g, 'O')
    .replace(/[+#!?]+$/g, '')
    .replace(/[×x:]/g, 'x')
    .replace(/=/g, '')
    .replace(/e\.p\.$/i, '')
    .trim();

export function validateFen(fen: string): { ok: true } | { ok: false; error: string } {
  try {
    const c = new Chess(fen);
    const board = c.board().flat();
    const kings = board.filter((p) => p?.type === 'k');
    if (kings.length !== 2) return { ok: false, error: 'Position must contain exactly one king per side.' };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Invalid FEN' };
  }
}

export class ChessGame {
  private chess: Chess;
  readonly startingFen: string;

  constructor(fen?: string) {
    this.startingFen = fen ?? STARTING_FEN;
    const v = validateFen(this.startingFen);
    if (!v.ok) throw new Error(`Invalid FEN: ${v.error}`);
    this.chess = new Chess(this.startingFen);
  }

  fen(): string {
    return this.chess.fen();
  }

  turn(): Color {
    return this.chess.turn() === 'w' ? 'white' : 'black';
  }

  /** Number of half-moves played since the starting position. */
  ply(): number {
    return this.chess.history().length;
  }

  isCheck(): boolean {
    return this.chess.isCheck();
  }

  halfmoveClock(): number {
    const n = Number(this.chess.fen().split(' ')[4]);
    return Number.isFinite(n) ? n : 0;
  }

  legalMoves(): LegalMove[] {
    return this.chess.moves({ verbose: true }).map(toLegal);
  }

  historySan(): string[] {
    return this.chess.history();
  }

  historyVerbose(): LegalMove[] {
    return this.chess.history({ verbose: true }).map(toLegal);
  }

  lastMove(): { from: string; to: string } | undefined {
    const h = this.chess.history({ verbose: true });
    const m = h[h.length - 1];
    return m ? { from: m.from, to: m.to } : undefined;
  }

  /** Resolve a proposed move against the current legal moves WITHOUT applying it. */
  resolve(input: string): ResolveResult {
    const raw = (input ?? '').trim().replace(/^["'`]+|["'`.,;]+$/g, '');
    if (!raw) return { ok: false, code: 'empty', reason: 'No move was provided.' };
    const legal = this.legalMoves();

    const lower = raw.toLowerCase().replace(/[-\s]/g, '');
    const uci = UCI_RE.exec(lower);
    if (uci) {
      const [, from, to, promo] = uci;
      const matches = legal.filter((m) => m.from === from && m.to === to);
      if (matches.length === 0) return { ok: false, code: 'illegal', reason: `${lower} is not a legal move in this position.` };
      const promoMoves = matches.filter((m) => m.promotion);
      if (promoMoves.length && !promo)
        return { ok: false, code: 'missing-promotion', reason: `${lower} is a pawn promotion; append the piece (q, r, b or n), e.g. ${lower}q.` };
      const exact = matches.find((m) => (m.promotion ?? '') === (promo ?? ''));
      if (!exact) return { ok: false, code: 'illegal', reason: `${lower} is not a legal move in this position.` };
      return { ok: true, move: exact };
    }

    const wanted = normalizeSan(raw);
    if (/^[KQRBNOP]?[a-h]?[1-8]?x?[a-h]?[1-8]?[qrbnQRBN]?$|^O-O(-O)?$/.test(wanted) && wanted.length >= 2) {
      const hits = legal.filter((m) => normalizeSan(m.san) === wanted || (m.promotion && normalizeSan(m.san) === wanted.replace(/[qrbn]$/i, (c) => c.toUpperCase())));
      if (hits.length === 1) return { ok: true, move: hits[0] };
      if (hits.length > 1) return { ok: false, code: 'ambiguous', reason: `"${raw}" matches several legal moves.` };
      return { ok: false, code: 'illegal', reason: `"${raw}" is not a legal move in this position.` };
    }
    return { ok: false, code: 'unrecognized', reason: `"${raw}" is not a recognizable move (use UCI like e2e4 or SAN like Nf3).` };
  }

  /** Resolve and apply. */
  play(input: string): ResolveResult {
    const r = this.resolve(input);
    if (!r.ok) return r;
    this.chess.move({ from: r.move.from, to: r.move.to, promotion: r.move.promotion });
    return r;
  }

  outcome(opts: { autoClaimDraws: boolean } = { autoClaimDraws: true }): GameOutcome | null {
    const c = this.chess;
    if (c.isCheckmate()) {
      const winner: Color = c.turn() === 'w' ? 'black' : 'white';
      return { result: winner === 'white' ? '1-0' : '0-1', reason: 'checkmate', winner };
    }
    if (c.isStalemate()) return { result: '1/2-1/2', reason: 'stalemate' };
    if (c.isInsufficientMaterial()) return { result: '1/2-1/2', reason: 'insufficient-material' };
    if (this.halfmoveClock() >= 150) return { result: '1/2-1/2', reason: 'seventy-five-move-rule' };
    if (opts.autoClaimDraws) {
      if (c.isThreefoldRepetition()) return { result: '1/2-1/2', reason: 'threefold-repetition' };
      if (c.isDrawByFiftyMoves()) return { result: '1/2-1/2', reason: 'fifty-move-rule' };
    }
    return null;
  }

  pgn(headers: Record<string, string> = {}, result: GameResult = '*'): string {
    const c = new Chess(this.startingFen);
    for (const m of this.chess.history({ verbose: true })) c.move({ from: m.from, to: m.to, promotion: m.promotion });
    const base: Record<string, string> = {
      Event: 'AI Chess Arena',
      Site: 'localhost',
      Date: new Date().toISOString().slice(0, 10).replace(/-/g, '.'),
      Round: '-',
      White: 'White',
      Black: 'Black',
      ...headers,
      Result: result,
    };
    for (const [k, v] of Object.entries(base)) c.setHeader(k, v.replace(/["\\\r\n]/g, ' '));
    if (this.startingFen !== STARTING_FEN) {
      c.setHeader('SetUp', '1');
      c.setHeader('FEN', this.startingFen);
    }
    return c.pgn();
  }
}

/** Replays a UCI move list from a starting FEN; used by the UI for replay (read-only). */
export function replayPositions(startingFen: string, ucis: string[]): { fen: string; san: string; from: string; to: string }[] {
  const g = new ChessGame(startingFen);
  const out: { fen: string; san: string; from: string; to: string }[] = [];
  for (const u of ucis) {
    const r = g.play(u);
    if (!r.ok) break;
    out.push({ fen: g.fen(), san: r.move.san, from: r.move.from, to: r.move.to });
  }
  return out;
}
