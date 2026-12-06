import type { Color, MatchSnapshot } from '@arena/shared';
import { Badge, Card, Dot } from '../../components/ui';
import { useNow } from '../../components/useNow';
import { fmtClock, fmtMs } from '../../lib/format';

export function PlayerCard({ color, snap, connected }: { color: Color; snap: MatchSnapshot; connected: boolean }) {
  const meta = snap.players[color];
  const st = snap.stats[color];
  const thinking = snap.thinking?.color === color ? snap.thinking : undefined;
  const now = useNow(!!thinking);
  const done = snap.phase === 'FINISHED' || snap.phase === 'STOPPED';
  const won = snap.result === (color === 'white' ? '1-0' : '0-1');
  const failed = snap.failure?.color === color;
  const lastExplained = [...snap.moves].reverse().find((m) => m.color === color && m.explanation);

  let status: { text: string; tone: 'good' | 'bad' | 'warn' | 'idle' | 'accent'; pulse?: boolean };
  if (done) status = won ? { text: 'Winner', tone: 'good' } : snap.result === '1/2-1/2' ? { text: 'Draw', tone: 'idle' } : snap.result === '*' ? { text: 'Stopped', tone: 'idle' } : { text: 'Lost', tone: 'idle' };
  else if (failed) status = { text: 'Turn failed', tone: 'bad' };
  else if (snap.phase === 'PAUSED') status = { text: 'Paused', tone: 'warn' };
  else if (thinking) status = { text: thinking.human ? 'Your move' : thinking.attempt ? `Correcting (${thinking.attempt})` : 'Thinking', tone: 'accent', pulse: true };
  else status = { text: snap.turn === color ? 'Up next' : 'Waiting', tone: 'idle' };

  return (
    <Card className={`p-4 transition-colors ${thinking ? 'border-accent-dim' : ''}`}>
      <div className="mb-3 flex items-center gap-2 text-[11px] uppercase tracking-[0.08em] text-muted">
        <span className={`size-3 rounded-full border ${color === 'white' ? 'border-[#c9c5bb] bg-[#e9e6df]' : 'border-line-strong bg-[#1a1c20]'}`} />
        {color}
      </div>
      <div className="text-[15px] font-medium leading-snug">{meta.displayName}</div>
      <div className="mt-0.5 text-xs text-muted">{meta.provider}{meta.thinkingEffort ? ` · effort ${meta.thinkingEffort}` : ''}</div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Badge title="Execution method">{meta.executionMethod}</Badge>
        {meta.simulation && <Badge tone="warn">simulation</Badge>}
      </div>

      <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-xs">
        <span className="flex items-center gap-1.5"><Dot tone={status.tone} pulse={status.pulse} />{status.text}</span>
        <span className="flex items-center gap-1.5 text-muted"><Dot tone={meta.kind === 'human' || connected ? 'good' : 'bad'} />{meta.kind === 'human' ? 'local' : connected ? 'connected' : 'offline'}</span>
      </div>
      <div className="mt-2 num text-2xl tracking-tight text-ink">{thinking ? fmtClock(now - thinking.since) : '--:--'}</div>
      <div className="text-[11px] text-faint">current thinking time</div>

      <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-line pt-3 text-xs">
        {([['Moves', st.moves], ['Avg think', st.moves ? fmtMs(st.totalThinkingMs / st.moves) : '—'], ['Illegal', st.illegalMoves], ['Retries', st.retries], ['Timeouts', st.timeouts], ['Errors', st.errors]] as const).map(([k, v]) => (
          <div key={k} className="flex justify-between"><dt className="text-muted">{k}</dt><dd className="num">{v}</dd></div>
        ))}
      </dl>
      {lastExplained && (
        <div className="mt-3 border-t border-line pt-3 text-xs">
          <div className="mb-0.5 text-[10px] uppercase tracking-wider text-faint">Said about {lastExplained.san}</div>
          <p className="italic text-muted">“{lastExplained.explanation}”</p>
        </div>
      )}
    </Card>
  );
}
