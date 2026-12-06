import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { Button, Card, Input, Spinner } from './ui';

export function ConnectScreen() {
  const { origin, setOrigin, probe, connectorReachable, pairWith, conn, connReason, notice } = useStore();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const [adv, setAdv] = useState(false);

  useEffect(() => { const t = setInterval(() => void probe(), 3000); return () => clearInterval(t); }, [probe]);

  const submit = async () => {
    setBusy(true); setErr(undefined);
    try { await pairWith(code); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };

  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="fade-in w-full max-w-md">
        <div className="mb-6 flex items-center gap-3">
          <svg width="28" height="28" viewBox="0 0 32 32" fill="none" stroke="#c8a45c" strokeWidth="1.6" strokeLinejoin="round"><path d="M10 25h12M11.5 25l1.2-6.5-2.2-2 3.2-3.2-1.2-3.3h7l-1.2 3.3 3.2 3.2-2.2 2L20.5 25z" /></svg>
          <div><h1 className="text-lg font-medium tracking-tight">AI Chess Arena</h1><p className="text-xs text-muted">Pit the models you already have against each other. No API keys.</p></div>
        </div>
        <Card className="p-5">
          <div className="mb-4 flex items-center justify-between text-xs">
            <span className="text-muted">Local connector</span>
            <span className={connectorReachable ? 'text-good' : connectorReachable === false ? 'text-bad' : 'text-muted'}>
              {connectorReachable ? 'Found' : connectorReachable === false ? 'Not running' : 'Checking…'}
            </span>
          </div>
          {connectorReachable === false ? (
            <div className="space-y-3 text-sm">
              <p className="text-muted">The connector is a small local program that talks to your installed AI tools. Start it in a terminal:</p>
              <pre className="num overflow-x-auto rounded-md border border-line bg-bg p-3 text-xs text-ink">npm run build{'\n'}npm start</pre>
              <p className="text-xs text-faint">Developing? <span className="num">npm run dev</span> starts both. Looking at <span className="num">{origin}</span>.</p>
            </div>
          ) : (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (code.trim()) void submit(); }}>
              <label className="block">
                <span className="mb-1 block text-xs text-muted">Pairing code shown in the connector terminal</span>
                <Input autoFocus value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="XXXX-XXXX-XXXX-XXXX" className="num text-center tracking-widest" maxLength={24} spellCheck={false} autoComplete="off" />
              </label>
              <Button variant="primary" className="w-full" disabled={busy || !code.trim()} type="submit">{busy ? <Spinner /> : null} Authorize this browser</Button>
              {(err || connReason) && <p className="text-xs text-bad">{err ?? connReason}</p>}
              {notice && <p className="text-xs text-warn">{notice}</p>}
              <p className="text-[11px] leading-relaxed text-faint">The code is single-use and only lives in your terminal. Pairing lets this browser tab control the connector on your machine.</p>
            </form>
          )}
        </Card>
        <button className="mt-4 text-xs text-faint hover:text-muted cursor-pointer" onClick={() => setAdv(!adv)}>{adv ? 'Hide' : 'Advanced'}</button>
        {adv && (
          <div className="mt-2 space-y-1">
            <span className="block text-xs text-muted">Connector address (loopback only)</span>
            <Input className="num" value={origin} onChange={(e) => setOrigin(e.target.value)} onBlur={() => void probe()} />
          </div>
        )}
        {conn === 'connecting' && <p className="mt-4 text-xs text-muted">Connecting…</p>}
      </div>
    </div>
  );
}
