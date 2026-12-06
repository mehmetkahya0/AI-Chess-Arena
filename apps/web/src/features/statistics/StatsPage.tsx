import { useMemo, useState } from 'react';
import { Badge, Card, CardTitle, Empty, Select, Toggle } from '../../components/ui';
import { aggregate, headToHead, type ModelRow } from '../../lib/stats';
import { fmtMs, pct } from '../../lib/format';
import { useStore } from '../../store';

const evTone = { none: 'neutral', anecdotal: 'bad', weak: 'warn', moderate: 'neutral' } as const;
const evText = { none: '—', anecdotal: 'anecdotal', weak: 'weak', moderate: 'moderate' } as const;

export function StatsPage() {
  const records = useStore((s) => s.records);
  const [sim, setSim] = useState(false);
  const rows = useMemo(() => aggregate(records, { includeSimulation: sim }), [records, sim]);
  const [a, setA] = useState(''); const [b, setB] = useState('');
  const h2h = useMemo(() => (a && b && a !== b ? headToHead(records, a, b, sim) : null), [records, a, b, sim]);
  const la = rows.find((r) => r.key === a)?.label; const lb = rows.find((r) => r.key === b)?.label;

  return (
    <div className="mx-auto max-w-[1180px] space-y-5 p-6 fade-in">
      <div className="flex items-end justify-between">
        <div><h2 className="text-lg font-medium tracking-tight">Model statistics</h2><p className="text-xs text-muted">Aggregated from matches saved in this browser. Human games and unfinished games are excluded.</p></div>
        <Toggle checked={sim} onChange={setSim} label="Include simulation matches" />
      </div>

      <div className="rounded-md border border-line bg-panel px-4 py-3 text-xs leading-relaxed text-muted">
        <span className="text-ink">Read this carefully:</span> results show what happened in these games, not model strength. Chess outcomes are noisy and depend on colour, prompt and settings.
        Fewer than 10 games is <span className="text-bad">anecdotal</span>, 10–29 <span className="text-warn">weak</span>; even 30+ is only moderate evidence. The range is a 95% Wilson interval for the score rate (win = 1, draw = ½).
      </div>

      {rows.length === 0 ? <Card><Empty title="No qualifying matches">Play at least one finished AI-vs-AI match with real models.</Empty></Card> : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-left text-xs">
            <thead><tr className="border-b border-line text-[11px] uppercase tracking-wider text-faint">
              {['Model', 'Games', 'W', 'L', 'D', 'Win rate', 'Score (95% range)', 'Evidence', 'Avg think', 'Total think', 'Illegal', 'Retries', 'Timeouts', 'Avg moves'].map((h) => <th key={h} className="px-3 py-2.5 font-medium">{h}</th>)}
            </tr></thead>
            <tbody>
              {rows.map((r) => <Row key={r.key} r={r} />)}
            </tbody>
          </table>
        </Card>
      )}

      {rows.length >= 2 && (
        <Card>
          <CardTitle>Compare two models</CardTitle>
          <div className="grid gap-4 p-4 pt-1 md:grid-cols-2">
            <Select value={a} onChange={(e) => setA(e.target.value)}><option value="">Model A…</option>{rows.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</Select>
            <Select value={b} onChange={(e) => setB(e.target.value)}><option value="">Model B…</option>{rows.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</Select>
          </div>
          {h2h && (
            <div className="border-t border-line p-4 text-sm">
              {h2h.games === 0 ? <span className="text-muted">These two have not played each other.</span> : (
                <>
                  <div className="flex items-center justify-between"><span>{la}</span><span className="num text-accent">{h2h.aWins} – {h2h.draws} – {h2h.bWins}</span><span>{lb}</span></div>
                  <div className="mt-2 flex h-2 overflow-hidden rounded bg-bg">
                    <div className="bg-accent" style={{ width: `${(h2h.aWins / h2h.games) * 100}%` }} /><div className="bg-faint" style={{ width: `${(h2h.draws / h2h.games) * 100}%` }} /><div className="bg-[#6d7a8a]" style={{ width: `${(h2h.bWins / h2h.games) * 100}%` }} />
                  </div>
                  <p className="mt-2 text-xs text-muted">{h2h.games} head-to-head game{h2h.games === 1 ? '' : 's'}. {h2h.games < 10 ? 'Too few games to say which model is stronger.' : 'Still a small sample; treat as indicative only.'}</p>
                </>
              )}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

function Row({ r }: { r: ModelRow }) {
  return (
    <tr className="border-b border-line last:border-0 hover:bg-raised/50">
      <td className="px-3 py-2.5"><div className="text-[13px] text-ink">{r.label}</div><div className="text-[11px] text-faint">{r.provider}</div></td>
      <td className="num px-3">{r.games}</td><td className="num px-3 text-good">{r.wins}</td><td className="num px-3 text-bad">{r.losses}</td><td className="num px-3 text-muted">{r.draws}</td>
      <td className="num px-3">{r.games ? pct(r.wins / r.games) : '—'}</td>
      <td className="px-3">
        <div className="num">{pct(r.score)} <span className="text-faint">({pct(r.lo)}–{pct(r.hi)})</span></div>
        <div className="relative mt-1 h-1 w-28 rounded bg-bg"><div className="absolute h-1 rounded bg-accent-dim" style={{ left: `${r.lo * 100}%`, width: `${(r.hi - r.lo) * 100}%` }} /><div className="absolute -top-0.5 h-2 w-0.5 bg-accent" style={{ left: `${r.score * 100}%` }} /></div>
      </td>
      <td className="px-3"><Badge tone={evTone[r.evidence]}>{evText[r.evidence]}</Badge></td>
      <td className="num px-3">{r.moves ? fmtMs(r.avgThinkingMs) : '—'}</td><td className="num px-3 text-muted">{fmtMs(r.totalThinkingMs)}</td>
      <td className="num px-3">{r.illegal}</td><td className="num px-3">{r.retries}</td><td className="num px-3">{r.timeouts}</td><td className="num px-3">{r.avgMoves.toFixed(0)}</td>
    </tr>
  );
}
