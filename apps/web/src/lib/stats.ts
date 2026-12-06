import type { MatchRecord, PlayerMeta, PlayerStats } from '@arena/shared';

export interface ModelKey { key: string; label: string; provider: string }
export interface ModelRow extends ModelKey {
  games: number; wins: number; losses: number; draws: number;
  score: number; // (W + D/2) / N
  lo: number; hi: number; // Wilson 95% interval for the score rate
  totalThinkingMs: number; moves: number; avgThinkingMs: number;
  illegal: number; retries: number; timeouts: number; errors: number; avgMoves: number;
  evidence: 'none' | 'anecdotal' | 'weak' | 'moderate';
}

export const keyOf = (m: PlayerMeta): ModelKey => ({
  key: `${m.adapterId}|${m.modelId}|${m.thinkingEffort ?? ''}`,
  label: m.displayName + (m.thinkingEffort ? ` · ${m.thinkingEffort}` : ''),
  provider: m.provider,
});

export function wilson(score: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 1];
  const p = score / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
}

export function evidenceLevel(n: number): ModelRow['evidence'] {
  return n === 0 ? 'none' : n < 10 ? 'anecdotal' : n < 30 ? 'weak' : 'moderate';
}

/** Aggregates finished records. Human players, simulations and unfinished/aborted games are excluded from model stats. */
export function aggregate(records: MatchRecord[], opts: { includeSimulation: boolean }): ModelRow[] {
  const rows = new Map<string, ModelRow>();
  const get = (k: ModelKey) => {
    let r = rows.get(k.key);
    if (!r) rows.set(k.key, (r = { ...k, games: 0, wins: 0, losses: 0, draws: 0, score: 0, lo: 0, hi: 1, totalThinkingMs: 0, moves: 0, avgThinkingMs: 0, illegal: 0, retries: 0, timeouts: 0, errors: 0, avgMoves: 0, evidence: 'none' }));
    return r;
  };
  const movesSum = new Map<string, number>();
  for (const rec of records) {
    if (rec.result === '*' || (rec.simulation && !opts.includeSimulation)) continue;
    for (const color of ['white', 'black'] as const) {
      const meta = rec.players[color];
      if (meta.kind !== 'agent') continue;
      const row = get(keyOf(meta));
      const st: PlayerStats = rec.stats[color];
      row.games++;
      if (rec.result === '1/2-1/2') row.draws++;
      else if ((rec.result === '1-0') === (color === 'white')) row.wins++;
      else row.losses++;
      row.totalThinkingMs += st.totalThinkingMs; row.moves += st.moves;
      row.illegal += st.illegalMoves; row.retries += st.retries; row.timeouts += st.timeouts; row.errors += st.errors;
      movesSum.set(row.key, (movesSum.get(row.key) ?? 0) + Math.ceil(rec.moves.length / 2));
    }
  }
  for (const r of rows.values()) {
    r.score = r.games ? (r.wins + r.draws / 2) / r.games : 0;
    [r.lo, r.hi] = wilson(r.wins + r.draws / 2, r.games);
    r.avgThinkingMs = r.moves ? r.totalThinkingMs / r.moves : 0;
    r.avgMoves = r.games ? (movesSum.get(r.key) ?? 0) / r.games : 0;
    r.evidence = evidenceLevel(r.games);
  }
  return [...rows.values()].sort((a, b) => b.score - a.score || b.games - a.games);
}

export function headToHead(records: MatchRecord[], a: string, b: string, includeSimulation: boolean) {
  let aw = 0, bw = 0, d = 0;
  for (const rec of records) {
    if (rec.result === '*' || (rec.simulation && !includeSimulation)) continue;
    const kw = keyOf(rec.players.white).key, kb = keyOf(rec.players.black).key;
    if (!((kw === a && kb === b) || (kw === b && kb === a))) continue;
    if (rec.result === '1/2-1/2') d++;
    else { const whiteWon = rec.result === '1-0'; const winner = whiteWon ? kw : kb; winner === a ? aw++ : bw++; }
  }
  return { aWins: aw, bWins: bw, draws: d, games: aw + bw + d };
}
