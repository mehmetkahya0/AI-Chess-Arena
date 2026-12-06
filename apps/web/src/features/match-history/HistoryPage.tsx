import { useEffect, useMemo, useState } from 'react';
import { replayPositions } from '@arena/chess-engine';
import type { MatchRecord } from '@arena/shared';
import { Board } from '../../components/Board';
import { Badge, Button, Card, CardTitle, Empty } from '../../components/ui';
import { download, fmtDate, fmtMs, reasonLabel } from '../../lib/format';
import { useStore } from '../../store';
import { MoveList } from '../arena/MoveList';

const resultText = (r: MatchRecord) => (r.result === '1-0' ? '1–0' : r.result === '0-1' ? '0–1' : r.result === '1/2-1/2' ? '½–½' : '·');

export function HistoryPage() {
  const { records, replayId, setView, deleteRecord, setSetup, snapshot } = useStore();
  const [sel, setSel] = useState<string | undefined>(replayId);
  const rec = records.find((r) => r.id === sel) ?? records[0];
  useEffect(() => { if (!sel && records[0]) setSel(records[0].id); }, [records, sel]);

  if (records.length === 0) return <Empty title="No saved matches">Finished and stopped matches are stored in this browser (IndexedDB). Credentials are never stored.</Empty>;

  const rerun = (r: MatchRecord) => {
    setSetup({ white: r.config.players.white, black: r.config.players.black, settings: r.config.settings });
    setView('setup');
  };

  return (
    <div className="mx-auto grid max-w-[1280px] gap-5 p-6 fade-in lg:grid-cols-[340px_minmax(0,1fr)]">
      <Card className="max-h-[calc(100vh-110px)] overflow-hidden flex flex-col">
        <CardTitle>{records.length} saved match{records.length === 1 ? '' : 'es'}</CardTitle>
        <ul className="overflow-y-auto">
          {records.map((r) => (
            <li key={r.id}>
              <button onClick={() => setSel(r.id)} className={`w-full cursor-pointer border-t border-line px-4 py-2.5 text-left transition-colors hover:bg-raised ${rec?.id === r.id ? 'bg-raised' : ''}`}>
                <div className="flex items-center justify-between text-[13px]"><span className="truncate pr-2">{r.players.white.displayName} <span className="text-faint">vs</span> {r.players.black.displayName}</span><span className="num text-accent">{resultText(r)}</span></div>
                <div className="mt-0.5 flex items-center gap-2 text-[11px] text-faint">{fmtDate(r.startedAt)}{r.simulation && <Badge tone="warn">sim</Badge>}</div>
              </button>
            </li>
          ))}
        </ul>
      </Card>
      {rec && <Replay key={rec.id} rec={rec} onRerun={() => rerun(rec)} onDelete={async () => { await deleteRecord(rec.id); setSel(undefined); }} running={!!snapshot && snapshot.matchId === rec.id} />}
    </div>
  );
}

function Replay({ rec, onRerun, onDelete }: { rec: MatchRecord; onRerun(): void; onDelete(): void; running: boolean }) {
  const frames = useMemo(() => replayPositions(rec.startingFen, rec.moves.map((m) => m.uci)), [rec]);
  const [i, setI] = useState(frames.length); // 0 = start position, n = after n-th half-move
  const [play, setPlay] = useState(false);
  const [flip, setFlip] = useState(false);
  useEffect(() => {
    if (!play) return;
    const t = setInterval(() => setI((x) => { if (x >= frames.length) { setPlay(false); return x; } return x + 1; }), 700);
    return () => clearInterval(t);
  }, [play, frames.length]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.target as HTMLElement)?.tagName === 'TEXTAREA') return; if (e.key === 'ArrowLeft') setI((x) => Math.max(0, x - 1)); if (e.key === 'ArrowRight') setI((x) => Math.min(frames.length, x + 1)); };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, [frames.length]);

  const cur = i > 0 ? frames[i - 1] : undefined;
  const fen = cur?.fen ?? rec.startingFen;
  const move = i > 0 ? rec.moves[i - 1] : undefined;
  const dur = (rec.endedAt - rec.startedAt);

  return (
    <div className="space-y-4">
      <div className="grid gap-5 xl:grid-cols-[minmax(0,520px)_minmax(0,1fr)]">
        <div className="space-y-3">
          <Board fen={fen} orientation={flip ? 'black' : 'white'} lastMove={cur ? { from: cur.from, to: cur.to } : undefined} />
          <div className="flex items-center justify-center gap-1.5">
            <Button size="sm" onClick={() => { setPlay(false); setI(0); }}>⏮</Button>
            <Button size="sm" onClick={() => setI(Math.max(0, i - 1))}>◀</Button>
            <Button size="sm" variant="primary" onClick={() => { if (i >= frames.length) setI(0); setPlay(!play); }}>{play ? 'Pause' : 'Play'}</Button>
            <Button size="sm" onClick={() => setI(Math.min(frames.length, i + 1))}>▶</Button>
            <Button size="sm" onClick={() => { setPlay(false); setI(frames.length); }}>⏭</Button>
            <Button size="sm" variant="ghost" onClick={() => setFlip(!flip)}>Flip</Button>
          </div>
          {move && <div className="text-center text-xs text-muted"><span className="num text-ink">{move.san}</span> · {fmtMs(move.durationMs)}{move.attempts > 1 ? ` · ${move.attempts} attempts` : ''}{move.explanation && <span className="italic"> · “{move.explanation}”</span>}</div>}
        </div>
        <div className="space-y-4">
          <Card className="p-4 text-sm">
            <div className="flex items-baseline justify-between"><div className="font-medium">{rec.players.white.displayName} <span className="text-faint">vs</span> {rec.players.black.displayName}</div><div className="num text-accent">{resultText(rec)}</div></div>
            <div className="mt-1 text-xs text-muted">{reasonLabel[rec.reason] ?? rec.reason} · {fmtDate(rec.startedAt)} · {fmtMs(dur)}</div>
            <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
              {(['white', 'black'] as const).map((c) => (
                <div key={c} className="rounded-md border border-line p-2.5">
                  <div className="mb-1 text-[10px] uppercase tracking-wider text-faint">{c}</div>
                  <div className="truncate">{rec.players[c].displayName}</div>
                  <div className="truncate text-faint">{rec.players[c].provider} · {rec.players[c].modelId}</div>
                  <div className="mt-1 text-muted num">illegal {rec.stats[c].illegalMoves} · retries {rec.stats[c].retries} · timeouts {rec.stats[c].timeouts}</div>
                </div>
              ))}
            </div>
            {rec.simulation && <p className="mt-2 text-xs text-warn">Simulation match — not a measurement of any AI model.</p>}
          </Card>
          <MoveList moves={rec.moves} active={i} onSelect={(p) => { setPlay(false); setI(p); }} />
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => download(`match-${rec.id.slice(0, 8)}.pgn`, rec.pgn)}>Export PGN</Button>
            <Button onClick={() => download(`match-${rec.id.slice(0, 8)}.json`, JSON.stringify(rec, null, 2), 'application/json')}>Export JSON</Button>
            <Button onClick={onRerun}>Rerun with same configuration</Button>
            <Button variant="danger" onClick={() => { if (confirm('Delete this match from this browser?')) onDelete(); }}>Delete</Button>
          </div>
        </div>
      </div>
      <details className="rounded-lg border border-line bg-panel text-xs">
        <summary className="cursor-pointer px-4 py-2.5 text-muted">Event log ({rec.events.filter((e) => e.type !== 'match.state').length})</summary>
        <div className="max-h-60 overflow-y-auto px-4 pb-3 num leading-6 text-muted">
          {rec.events.filter((e) => e.type !== 'match.state').map((e) => <div key={e.seq}><span className="text-faint">+{fmtMs(e.ts - rec.startedAt)}</span> <span className="text-ink">{e.type}</span> {e.message}</div>)}
        </div>
      </details>
    </div>
  );
}
