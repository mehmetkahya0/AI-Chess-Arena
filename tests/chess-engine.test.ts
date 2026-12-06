import { describe, expect, it } from 'vitest';
import { ChessGame, replayPositions, validateFen } from '@arena/chess-engine';

const play = (g: ChessGame, ...moves: string[]) => moves.forEach((m) => expect(g.play(m).ok).toBe(true));

describe('chess engine', () => {
  it('plays legal UCI and SAN, rejects illegal', () => {
    const g = new ChessGame();
    expect(g.play('e2e4').ok).toBe(true);
    expect(g.play('e7e5').ok).toBe(true);
    expect(g.play('Nf3').ok).toBe(true);
    const bad = g.play('e7e5');
    expect(bad.ok).toBe(false);
    expect(g.resolve('zzzz').ok).toBe(false);
    expect(g.resolve('').ok).toBe(false);
    expect(g.ply()).toBe(3);
    expect(g.turn()).toBe('black');
  });
  it('resolve does not mutate', () => {
    const g = new ChessGame();
    g.resolve('e2e4');
    expect(g.ply()).toBe(0);
  });
  it('detects checkmate (fool\'s mate)', () => {
    const g = new ChessGame();
    play(g, 'f2f3', 'e7e5', 'g2g4', 'd8h4');
    expect(g.outcome()).toMatchObject({ result: '0-1', reason: 'checkmate', winner: 'black' });
    expect(g.isCheck()).toBe(true);
  });
  it('detects stalemate', () => {
    const g = new ChessGame('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
    expect(g.outcome()).toMatchObject({ result: '1/2-1/2', reason: 'stalemate' });
  });
  it('handles castling both ways', () => {
    const g = new ChessGame('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    expect(g.legalMoves().map((m) => m.uci)).toEqual(expect.arrayContaining(['e1g1', 'e1c1']));
    expect(g.play('O-O').ok).toBe(true);
    expect(g.play('e8c8').ok).toBe(true);
    expect(g.fen()).toContain('2kr3r/8/8/8/8/8/8/R4RK1');
  });
  it('handles en passant', () => {
    const g = new ChessGame();
    play(g, 'e2e4', 'a7a6', 'e4e5', 'd7d5');
    const r = g.play('e5d6');
    expect(r.ok).toBe(true);
    expect(g.fen().split(' ')[0]).not.toContain('d5');
  });
  it('requires explicit promotion piece', () => {
    const g = new ChessGame('8/P6k/8/8/8/8/8/K7 w - - 0 1');
    const r = g.resolve('a7a8');
    expect(r).toMatchObject({ ok: false, code: 'missing-promotion' });
    expect(g.play('a7a8n').ok).toBe(true);
    expect(g.fen()).toContain('N');
    const h = new ChessGame('8/P6k/8/8/8/8/8/K7 w - - 0 1');
    expect(h.play('a8=Q').ok).toBe(true);
  });
  it('detects threefold repetition and honors autoClaimDraws', () => {
    const g = new ChessGame();
    play(g, 'g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8');
    expect(g.outcome()).toMatchObject({ reason: 'threefold-repetition' });
    expect(g.outcome({ autoClaimDraws: false })).toBeNull();
  });
  it('detects 50-move, 75-move and insufficient material', () => {
    expect(new ChessGame('4k3/8/8/8/8/8/8/R3K3 w - - 100 80').outcome()).toMatchObject({ reason: 'fifty-move-rule' });
    expect(new ChessGame('4k3/8/8/8/8/8/8/R3K3 w - - 100 80').outcome({ autoClaimDraws: false })).toBeNull();
    expect(new ChessGame('4k3/8/8/8/8/8/8/R3K3 w - - 150 90').outcome({ autoClaimDraws: false })).toMatchObject({ reason: 'seventy-five-move-rule' });
    expect(new ChessGame('4k3/8/8/8/8/8/8/4K3 w - - 0 1').outcome()).toMatchObject({ reason: 'insufficient-material' });
  });
  it('validates FEN', () => {
    expect(validateFen('nonsense').ok).toBe(false);
    expect(validateFen('8/8/8/8/8/8/8/8 w - - 0 1').ok).toBe(false);
    expect(validateFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1').ok).toBe(true);
    expect(() => new ChessGame('bad')).toThrow();
  });
  it('exports PGN with headers and replays it', () => {
    const g = new ChessGame();
    play(g, 'e2e4', 'e7e5', 'g1f3');
    const pgn = g.pgn({ White: 'A', Black: 'B' }, '*');
    expect(pgn).toContain('[White "A"]');
    expect(pgn).toContain('1. e4 e5 2. Nf3');
    const custom = new ChessGame('4k3/8/8/8/8/8/8/R3K3 w - - 0 1');
    expect(custom.pgn()).toContain('[SetUp "1"]');
    expect(replayPositions(g.startingFen, ['e2e4', 'e7e5']).length).toBe(2);
  });
});
