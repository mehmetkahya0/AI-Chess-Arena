import { useEffect, useState } from 'react';
export function useNow(active: boolean, every = 250) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { if (!active) return; const t = setInterval(() => setNow(Date.now()), every); return () => clearInterval(t); }, [active, every]);
  return now;
}
