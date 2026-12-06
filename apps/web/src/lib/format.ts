export const fmtMs = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`);
export const fmtClock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
export const fmtDate = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
export const pct = (x: number) => `${Math.round(x * 100)}%`;
export function download(name: string, text: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/** Square of the king of `color` in a FEN, e.g. "e1" — used for the check highlight. */
export function kingSquare(fen: string, color: 'white' | 'black'): string | null {
  const rows = fen.split(' ')[0].split('/');
  const target = color === 'white' ? 'K' : 'k';
  for (let r = 0; r < 8; r++) {
    let f = 0;
    for (const ch of rows[r]) {
      if (/\d/.test(ch)) f += Number(ch);
      else { if (ch === target) return 'abcdefgh'[f] + (8 - r); f++; }
    }
  }
  return null;
}
export const reasonLabel: Record<string, string> = {
  checkmate: 'Checkmate', stalemate: 'Stalemate', 'threefold-repetition': 'Threefold repetition', 'fifty-move-rule': '50-move rule',
  'seventy-five-move-rule': '75-move rule', 'insufficient-material': 'Insufficient material', resignation: 'Resignation',
  'max-moves': 'Move limit reached (adjudicated draw)', 'max-duration': 'Time limit reached (adjudicated draw)', stopped: 'Stopped', 'initialization-failed': 'Failed to start',
};
