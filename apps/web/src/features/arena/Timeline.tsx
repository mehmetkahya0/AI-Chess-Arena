import { useEffect, useRef, useState } from 'react';
import type { MatchEvent } from '@arena/shared';
import { Card, CardTitle } from '../../components/ui';
import { fmtMs } from '../../lib/format';

const tone = (t: string) =>
  t === 'move.played' ? 'text-good' : /failed|error|timeout/.test(t) ? 'text-bad' : /retry|stale|paused|validation_failed/.test(t) ? 'text-warn' : t.startsWith('match.') ? 'text-accent' : 'text-muted';

export function Timeline({ events }: { events: MatchEvent[] }) {
  const [verbose, setVerbose] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const shown = events.filter((e) => verbose || (e.type !== 'match.state' && e.type !== 'move.validation_started'));
  const t0 = events[0]?.ts ?? 0;
  useEffect(() => { const el = ref.current; if (el) el.scrollTop = el.scrollHeight; }, [shown.length]);
  return (
    <Card className="flex min-h-0 flex-col">
      <CardTitle right={<label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-muted"><input type="checkbox" className="accent-[#c8a45c]" checked={verbose} onChange={(e) => setVerbose(e.target.checked)} />all events</label>}>Live events</CardTitle>
      <div ref={ref} className="h-56 overflow-y-auto px-4 pb-3 num text-[12px] leading-6">
        {shown.length === 0 && <div className="py-6 text-center text-faint">No events yet.</div>}
        {shown.map((e) => (
          <div key={e.seq} className="flex gap-3">
            <span className="w-14 shrink-0 text-faint">+{fmtMs(e.ts - t0)}</span>
            <span className={`w-44 shrink-0 ${tone(e.type)}`}>{e.type}</span>
            <span className="w-12 shrink-0 text-faint">{e.color ? e.color[0].toUpperCase() : ''}{e.ply ? `·${e.ply}` : ''}</span>
            <span className="min-w-0 flex-1 truncate font-sans text-muted" title={e.message}>{e.message}</span>
            {e.durationMs !== undefined && <span className="shrink-0 text-faint">{fmtMs(e.durationMs)}</span>}
          </div>
        ))}
      </div>
    </Card>
  );
}
