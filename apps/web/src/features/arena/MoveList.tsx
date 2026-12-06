import { useEffect, useRef } from 'react';
import type { MoveRecord } from '@arena/shared';
import { fmtMs } from '../../lib/format';

export function MoveList({ moves, active, onSelect }: { moves: MoveRecord[]; active?: number; onSelect?: (ply: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' }); if (active === undefined && ref.current) ref.current.scrollTop = ref.current.scrollHeight; }, [moves.length, active]);
  const rows: [MoveRecord, MoveRecord?][] = [];
  for (let i = 0; i < moves.length; i += 2) rows.push([moves[i], moves[i + 1]]);
  const cell = (m?: MoveRecord) => m && (
    <button data-active={active === m.ply} onClick={() => onSelect?.(m.ply)} title={`${fmtMs(m.durationMs)}${m.attempts > 1 ? ` · ${m.attempts} attempts` : ''}`}
      className={`num flex-1 rounded px-1.5 py-0.5 text-left ${onSelect ? 'cursor-pointer hover:bg-raised' : 'cursor-default'} ${active === m.ply ? 'bg-raised text-accent' : ''}`}>
      {m.san}{m.attempts > 1 && <sup className="ml-0.5 text-warn">{m.attempts - 1}</sup>}
    </button>
  );
  return (
    <div ref={ref} className="max-h-40 overflow-y-auto rounded-lg border border-line bg-panel p-2 text-[13px]">
      {rows.length === 0 && <div className="py-3 text-center text-xs text-faint">No moves yet.</div>}
      {rows.map(([w, b], i) => (
        <div key={i} className="flex items-center"><span className="num w-8 shrink-0 text-right pr-2 text-faint">{i + 1}.</span>{cell(w)}{cell(b) ?? <span className="flex-1" />}</div>
      ))}
    </div>
  );
}
