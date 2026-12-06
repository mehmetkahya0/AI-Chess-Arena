import { useEffect } from 'react';
import { useStore, isTerminal, type View } from './store';
import { ConnectScreen } from './components/ConnectScreen';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Dot, Button } from './components/ui';
import { SetupPage } from './features/match-setup/SetupPage';
import { ArenaPage } from './features/arena/ArenaPage';
import { HistoryPage } from './features/match-history/HistoryPage';
import { StatsPage } from './features/statistics/StatsPage';

const tabs: { id: View; label: string }[] = [
  { id: 'setup', label: 'Match setup' },
  { id: 'arena', label: 'Arena' },
  { id: 'history', label: 'History' },
  { id: 'stats', label: 'Statistics' },
];

export function App() {
  const { init, conn, view, setView, info, snapshot, notice, error, clearNotice, dismissError } = useStore();
  useEffect(() => { void init(); }, [init]);

  if (conn !== 'connected' && conn !== 'disconnected' && conn !== 'connecting') return <ConnectScreen />;

  const live = snapshot && !isTerminal(snapshot);
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-6 border-b border-line bg-panel px-5">
        <div className="flex items-center gap-2.5">
          <svg width="20" height="20" viewBox="0 0 32 32" fill="none" stroke="#c8a45c" strokeWidth="1.8" strokeLinejoin="round"><path d="M10 25h12M11.5 25l1.2-6.5-2.2-2 3.2-3.2-1.2-3.3h7l-1.2 3.3 3.2 3.2-2.2 2L20.5 25z" /></svg>
          <span className="text-sm font-medium tracking-tight">AI Chess Arena</span>
        </div>
        <nav className="flex gap-1">
          {tabs.map((t) => (
            <button key={t.id} onClick={() => setView(t.id)} className={`relative h-8 cursor-pointer rounded-md px-3 text-sm transition-colors ${view === t.id ? 'bg-raised text-ink' : 'text-muted hover:text-ink'}`}>
              {t.label}
              {t.id === 'arena' && live && <span className="absolute right-1.5 top-1.5"><Dot tone="accent" pulse /></span>}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3 text-xs text-muted">
          {info?.simulation && <span className="rounded border border-[#5a4620] px-2 py-0.5 text-warn" title="The connector was started with --simulation">SIMULATION MODE</span>}
          <span className="flex items-center gap-1.5">
            <Dot tone={conn === 'connected' ? 'good' : conn === 'connecting' ? 'warn' : 'bad'} pulse={conn !== 'connected'} />
            {conn === 'connected' ? 'Connector connected' : conn === 'connecting' ? 'Connecting…' : 'Reconnecting…'}
          </span>
        </div>
      </header>

      {(notice || error || conn === 'disconnected') && (
        <div className="space-y-px">
          {conn === 'disconnected' && <Banner tone="warn">Connection to the connector was lost. Reconnecting… An active match is paused by the connector when no browser is attached.</Banner>}
          {notice && <Banner tone="warn" onClose={clearNotice}>{notice}</Banner>}
          {error && <Banner tone="bad" onClose={dismissError}>{error}</Banner>}
        </div>
      )}

      <main className="min-h-0 flex-1 overflow-auto">
        <ErrorBoundary key={view}>
          {view === 'setup' && <SetupPage />}
          {view === 'arena' && <ArenaPage />}
          {view === 'history' && <HistoryPage />}
          {view === 'stats' && <StatsPage />}
        </ErrorBoundary>
      </main>
    </div>
  );
}

function Banner({ tone, children, onClose }: { tone: 'warn' | 'bad'; children: React.ReactNode; onClose?: () => void }) {
  return (
    <div className={`flex items-center justify-between gap-4 px-5 py-2 text-xs ${tone === 'warn' ? 'bg-[#221c0e] text-warn' : 'bg-[#241615] text-bad'}`}>
      <span>{children}</span>
      {onClose && <Button size="sm" variant="ghost" onClick={onClose}>Dismiss</Button>}
    </div>
  );
}
