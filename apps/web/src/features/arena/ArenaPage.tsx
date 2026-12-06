import { useState } from 'react';
import { isTerminal, useStore } from '../../store';
import { Board } from '../../components/Board';
import { Badge, Button, Card, CardTitle, Empty } from '../../components/ui';
import { download, reasonLabel } from '../../lib/format';
import { PlayerCard } from './PlayerCard';
import { Timeline } from './Timeline';
import { MoveList } from './MoveList';
import { ChessGame } from '@arena/chess-engine';
import type { MatchRecord } from '@arena/shared';

export function ArenaPage() {
  const { snapshot: snap, events, control, resign, humanMove, setView, conn, records, series, cancelSeries } = useStore();
  const [flip, setFlip] = useState(false);
  if (!snap) return <Empty title="No match yet">Start one from <button className="text-accent underline" onClick={() => setView('setup')}>Match setup</button>.</Empty>;

  const done = isTerminal(snap);
  const humanTurn = snap.thinking?.human ? snap.thinking.color : undefined;
  const lastRecord: MatchRecord | undefined = records.find((r) => r.id === snap.matchId);
  const exportPgn = () => {
    const pgn = lastRecord?.pgn ?? buildPgn(snap);
    download(`ai-chess-arena-${snap.matchId.slice(0, 8)}.pgn`, pgn);
  };
  const totalMs = snap.stats.white.totalThinkingMs + snap.stats.black.totalThinkingMs;

  return (
    <div className="mx-auto max-w-[1280px] space-y-5 p-6 fade-in">
      {series && (
        <div className="flex items-center justify-between rounded-md border border-line bg-panel px-4 py-2 text-xs">
          <span className="text-muted">Best of {series.total} · game {Math.min(series.played + (series.status === 'running' ? 1 : 0), series.total)} · Player A <span className="text-ink">{series.a.kind === 'agent' ? series.a.modelId : ''}</span> vs Player B <span className="text-ink">{series.b.kind === 'agent' ? series.b.modelId : ''}</span> (colours alternate)</span>
          <span className="flex items-center gap-3"><span className="num text-accent">A {series.scoreA} – {series.scoreB} B</span>
            {series.status === 'running' ? <Button size="sm" variant="danger" onClick={cancelSeries}>Cancel series</Button> : <span className="text-muted">{series.message}</span>}</span>
        </div>
      )}
      {snap.simulation && <div className="rounded-md border border-[#5a4620] bg-[#1d180b] px-3 py-2 text-xs text-warn">Simulation: at least one player is a built-in test agent, not an AI model. This match is excluded from statistics by default.</div>}
      <div className="grid items-start gap-5 xl:grid-cols-[250px_minmax(0,1fr)_250px]">
        <PlayerCard color="white" snap={snap} connected={conn === 'connected'} />

        <div className="space-y-3">
          <div className="mx-auto w-full max-w-[640px]">
            <Board fen={snap.fen} orientation={flip ? 'black' : 'white'} lastMove={snap.lastMove} inCheck={snap.inCheck && !done} turn={snap.turn} onMove={humanTurn ? (uci) => void humanMove(uci) : undefined} />
          </div>

          {done ? (
            <Card className="p-4 text-center">
              <div className="text-base font-medium">{snap.result === '1-0' ? `${snap.players.white.displayName} wins` : snap.result === '0-1' ? `${snap.players.black.displayName} wins` : snap.result === '1/2-1/2' ? 'Draw' : 'Match stopped'}</div>
              <div className="mt-0.5 text-xs text-muted">{snap.reason ? reasonLabel[snap.reason] ?? snap.reason : ''} · {snap.moves.length} half-moves</div>
              <div className="mt-3 flex justify-center gap-2"><Button variant="primary" onClick={() => setView('setup')}>New match</Button><Button onClick={exportPgn}>Export PGN</Button><Button variant="ghost" onClick={() => setView('history')}>History</Button></div>
            </Card>
          ) : (
            <>
              {snap.failure && (
                <div className="rounded-md border border-[#552e2b] bg-[#1d1413] p-3 text-xs">
                  <div className="mb-1 font-medium text-bad">{snap.failure.color === 'white' ? 'White' : 'Black'}’s turn failed ({snap.failure.kind})</div>
                  <div className="mb-2 text-muted">{snap.failure.message}</div>
                  <div className="flex gap-2"><Button size="sm" variant="primary" onClick={() => void control('retry')}>Retry turn</Button><Button size="sm" variant="danger" onClick={() => void resign(snap.failure!.color)}>{snap.failure.color} resigns</Button></div>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-center gap-2">
                {snap.phase === 'PAUSED' ? <Button variant="primary" onClick={() => void control('resume')}>Resume</Button> : <Button onClick={() => void control('pause')} disabled={!['WHITE_THINKING', 'BLACK_THINKING', 'WHITE_MOVE_VALIDATION', 'BLACK_MOVE_VALIDATION', 'AWAITING_STEP'].includes(snap.phase)}>Pause</Button>}
                {snap.phase === 'AWAITING_STEP' && <Button variant="primary" onClick={() => void control('step')}>Next move</Button>}
                <Button variant="danger" onClick={() => void control('stop')}>Stop</Button>
                <Button variant="danger" onClick={() => void resign()} title="The side to move resigns">Resign</Button>
                <Button variant="ghost" onClick={() => setFlip(!flip)}>Flip board</Button>
                <Button variant="ghost" onClick={exportPgn}>PGN</Button>
              </div>
              {humanTurn && <p className="text-center text-xs text-accent">Your move as {humanTurn}: drag a piece. The connector validates it.</p>}
              {snap.phase === 'PAUSED' && <p className="text-center text-xs text-warn">Paused. The in-flight request was cancelled; resuming asks the model again.</p>}
            </>
          )}
          <MoveList moves={snap.moves} />
        </div>

        <PlayerCard color="black" snap={snap} connected={conn === 'connected'} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Timeline events={events} />
        <Card>
          <CardTitle>Match statistics</CardTitle>
          <dl className="space-y-1.5 px-4 pb-4 text-xs">
            {[['Phase', snap.phase.replace(/_/g, ' ').toLowerCase()], ['Half-moves', snap.moves.length], ['Total thinking', `${(totalMs / 1000).toFixed(1)} s`], ['Illegal answers', snap.stats.white.illegalMoves + snap.stats.black.illegalMoves], ['Timeouts', snap.stats.white.timeouts + snap.stats.black.timeouts], ['Retries', snap.stats.white.retries + snap.stats.black.retries]].map(([k, v]) => (
              <div key={String(k)} className="flex justify-between"><dt className="text-muted">{k}</dt><dd className="num">{v}</dd></div>
            ))}
          </dl>
          <div className="border-t border-line p-4"><div className="mb-1 text-[11px] uppercase tracking-wider text-faint">FEN</div><div className="num break-all text-[11px] text-muted">{snap.fen}</div></div>
          <div className="px-4 pb-4"><Badge tone={done ? 'neutral' : 'accent'}>match {snap.matchId.slice(0, 8)}</Badge></div>
        </Card>
      </div>
    </div>
  );
}

function buildPgn(snap: { startingFen: string; moves: { uci: string }[]; players: { white: { displayName: string }; black: { displayName: string } }; result?: string }) {
  const g = new ChessGame(snap.startingFen);
  for (const m of snap.moves) g.play(m.uci);
  return g.pgn({ White: snap.players.white.displayName, Black: snap.players.black.displayName }, (snap.result as any) ?? '*');
}
