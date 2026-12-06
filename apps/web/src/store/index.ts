import { create } from 'zustand';
import { DEFAULT_AGENT_TIMEOUT_MS, DEFAULT_SETTINGS, type AdapterInfo, type Color, type ConnectorInfo, type MatchConfig, type MatchEvent, type MatchRecord, type MatchSettings, type MatchSnapshot, type ModelInfo, type PlayerConfig } from '@arena/shared';
import { ConnectorClient, defaultConnectorOrigin, fetchInfo, pair, type ConnState } from '../services/connector';
import { matchStore } from '../services/db';

export type View = 'setup' | 'arena' | 'history' | 'stats';
export interface SetupState { white: PlayerConfig; black: PlayerConfig; settings: MatchSettings }

const LS = { origin: 'arena.origin', token: 'arena.token', setup: 'arena.setup.v1' };
const blankAgent = (): PlayerConfig => ({ kind: 'agent', adapterId: '', modelId: '', timeoutMs: DEFAULT_AGENT_TIMEOUT_MS, customInstructions: '' });
function loadSetup(): SetupState {
  try {
    const s = JSON.parse(localStorage.getItem(LS.setup) ?? '');
    if (s?.white && s?.black && s?.settings) return { ...s, settings: { ...DEFAULT_SETTINGS, ...s.settings } };
  } catch { /* ignore */ }
  return { white: blankAgent(), black: blankAgent(), settings: { ...DEFAULT_SETTINGS } };
}

export interface Series { total: number; a: PlayerConfig; b: PlayerConfig; settings: MatchSettings; scoreA: number; scoreB: number; played: number; matchIds: string[]; status: 'running' | 'done' | 'cancelled'; message?: string }

interface Store {
  series: Series | null;
  startSeries(total: 3 | 5): Promise<void>;
  cancelSeries(): void;
  conn: ConnState | 'idle' | 'pairing-needed';
  connReason?: string;
  origin: string;
  info?: ConnectorInfo;
  connectorReachable: boolean | null;
  agents: AdapterInfo[];
  agentsLoading: boolean;
  testing: Record<string, boolean>;
  snapshot: MatchSnapshot | null;
  events: MatchEvent[];
  notice?: string;
  error?: string;
  view: View;
  replayId?: string;
  setup: SetupState;
  records: MatchRecord[];
  autoStartAfterConnect: boolean;

  init(): Promise<void>;
  setOrigin(o: string): void;
  probe(): Promise<void>;
  pairWith(code: string): Promise<void>;
  forget(): void;
  setView(v: View, replayId?: string): void;
  setSetup(patch: Partial<SetupState> | ((s: SetupState) => SetupState)): void;
  refreshAgents(): Promise<void>;
  testModel(adapterId: string, modelId: string, effort?: string): Promise<void>;
  startMatch(config?: MatchConfig): Promise<void>;
  control(type: 'pause' | 'resume' | 'stop' | 'retry' | 'step'): Promise<void>;
  resign(color?: Color): Promise<void>;
  humanMove(move: string): Promise<void>;
  deleteRecord(id: string): Promise<void>;
  clearNotice(): void;
  dismissError(): void;
}

let client: ConnectorClient | null = null;
const seriesConfig = (sr: Series): MatchConfig => { const aWhite = sr.played % 2 === 0; return { players: { white: aWhite ? sr.a : sr.b, black: aWhite ? sr.b : sr.a }, settings: sr.settings }; };
let lastInstance: string | undefined;

export const useStore = create<Store>((set, get) => {
  const fail = (e: unknown) => set({ error: e instanceof Error ? e.message : String(e) });

  async function persistFinished() {
    try {
      const cur = await client?.request<{ record: MatchRecord | null }>({ type: 'match.current' } as any, 15000);
      const rec = cur?.record;
      if (rec) {
        if (rec.moves.length > 0) await matchStore.save(rec);
        await client!.request({ type: 'match.ack', matchId: rec.id } as any, 8000);
        set({ records: await matchStore.all() });
        await advanceSeries(rec);
      }
    } catch (e) { fail(e); }
  }

  async function advanceSeries(rec: MatchRecord) {
    const sr = get().series;
    if (!sr || sr.status !== 'running' || !sr.matchIds.includes(rec.id) || sr.matchIds.length !== sr.played + 1) return;
    if (rec.result === '*') return set({ series: { ...sr, status: 'cancelled', message: 'Series cancelled: a game was stopped or failed to finish.' } });
    const aWhite = sr.played % 2 === 0;
    const aWon = (rec.result === '1-0') === aWhite;
    const next: Series = { ...sr, played: sr.played + 1 };
    if (rec.result === '1/2-1/2') { next.scoreA += 0.5; next.scoreB += 0.5; } else if (aWon) next.scoreA += 1; else next.scoreB += 1;
    const need = sr.total / 2;
    if (next.scoreA > need || next.scoreB > need || next.played >= sr.total) {
      next.status = 'done';
      next.message = next.scoreA === next.scoreB ? 'Series drawn.' : (next.scoreA > next.scoreB ? 'Player A' : 'Player B') + ' wins the series.';
      return set({ series: next });
    }
    set({ series: next });
    setTimeout(() => { if (get().series === next) void startNext(); }, 1500);
  }

  async function startNext() {
    const sr = get().series;
    if (!sr || sr.status !== 'running') return;
    set({ events: [], snapshot: null });
    try {
      const r = await client!.request<{ matchId: string }>({ type: 'match.start', config: seriesConfig(sr) } as any, 30_000);
      const cur = get().series;
      if (cur) set({ series: { ...cur, matchIds: [...cur.matchIds, r.matchId] }, view: 'arena' });
    } catch (e) { fail(e); set({ series: { ...sr, status: 'cancelled', message: 'Series cancelled: could not start the next game.' } }); }
  }

  async function syncCurrent() {
    const cur = await client!.request<{ snapshot: MatchSnapshot | null; events: MatchEvent[]; record: MatchRecord | null }>({ type: 'match.current' } as any, 15000);
    set({ snapshot: cur.snapshot, events: cur.events });
    if (cur.record) await persistFinished();
  }

  function startClient(origin: string, token: string) {
    client?.close();
    client = new ConnectorClient(origin, token, {
      onState: (s, reason) => {
        if (s === 'unauthorized') {
          localStorage.removeItem(LS.token);
          set({ conn: 'pairing-needed', connReason: reason, notice: get().snapshot && !isTerminal(get().snapshot!) ? 'The connector restarted or your session ended. The previous match was NOT continued.' : undefined, snapshot: isTerminal(get().snapshot) ? get().snapshot : null });
          return;
        }
        set({ conn: s, connReason: reason });
        if (s === 'connected') {
          set({ agentsLoading: false });
          void syncCurrent().then(() => { if (get().autoStartAfterConnect) set({ autoStartAfterConnect: false }); }).catch(fail);
        }
      },
      onMessage: (m) => {
        if (m.type === 'connector') {
          if (lastInstance && lastInstance !== m.info.instanceId && get().snapshot && !isTerminal(get().snapshot!)) set({ snapshot: null, events: [], notice: 'The connector restarted. The previous match was not continued.' });
          lastInstance = m.info.instanceId;
          set({ info: m.info });
        } else if (m.type === 'agents') set({ agents: m.agents });
        else if (m.type === 'snapshot') set({ snapshot: m.snapshot });
        else if (m.type === 'event') {
          set((s) => ({ events: s.events.length && s.events[0].matchId !== m.event.matchId ? [m.event] : [...s.events, m.event].slice(-3000) }));
          if (m.event.type === 'match.started') set({ view: 'arena' });
          if (m.event.type === 'match.finished' || m.event.type === 'match.stopped') void persistFinished();
        }
      },
    });
    client.connect();
  }

  return {
    conn: 'idle', origin: localStorage.getItem(LS.origin) ?? defaultConnectorOrigin(), connectorReachable: null,
    agents: [], agentsLoading: false, testing: {}, snapshot: null, events: [], view: 'setup', setup: loadSetup(), records: [], autoStartAfterConnect: false, series: null,

    async init() {
      set({ records: await matchStore.all().catch(() => []) });
      const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
      const code = hash.get('pair');
      if (code) history.replaceState(null, '', location.pathname + location.search);
      await get().probe();
      const token = localStorage.getItem(LS.token);
      if (token && get().connectorReachable) startClient(get().origin, token);
      else set({ conn: 'pairing-needed' });
      if (code && get().connectorReachable) await get().pairWith(code).catch(() => {});
    },

    setOrigin(o) { localStorage.setItem(LS.origin, o); set({ origin: o }); },

    async probe() {
      try { const info = await fetchInfo(get().origin); set({ connectorReachable: true, info }); }
      catch { set({ connectorReachable: false }); }
    },

    async pairWith(code) {
      set({ error: undefined });
      const r = await pair(get().origin, code);
      localStorage.setItem(LS.token, r.token);
      lastInstance = r.connector.instanceId;
      set({ info: r.connector, notice: undefined });
      startClient(get().origin, r.token);
    },

    forget() { client?.close(); localStorage.removeItem(LS.token); set({ conn: 'pairing-needed', agents: [], snapshot: null, events: [] }); },
    setView(v, replayId) { set({ view: v, replayId }); },

    setSetup(patch) {
      set((s) => {
        const next = typeof patch === 'function' ? patch(s.setup) : { ...s.setup, ...patch };
        localStorage.setItem(LS.setup, JSON.stringify(next));
        return { setup: next };
      });
    },

    async refreshAgents() {
      set({ agentsLoading: true });
      try { const r = await client!.request<{ agents: AdapterInfo[] }>({ type: 'agents.refresh' } as any, 120_000); set({ agents: r.agents }); }
      catch (e) { fail(e); } finally { set({ agentsLoading: false }); }
    },

    async testModel(adapterId, modelId, effort) {
      const k = `${adapterId}|${modelId}`;
      set((s) => ({ testing: { ...s.testing, [k]: true } }));
      try { await client!.request({ type: 'agents.test', adapterId, modelId, ...(effort ? { thinkingEffort: effort } : {}) } as any, 180_000); }
      catch (e) { fail(e); }
      finally { set((s) => ({ testing: { ...s.testing, [k]: false } })); }
    },

    async startMatch(config) {
      const s = get().setup;
      const cfg: MatchConfig = config ?? { players: { white: s.white, black: s.black }, settings: s.settings };
      set({ error: undefined, notice: undefined, events: [], snapshot: null });
      try { await client!.request({ type: 'match.start', config: cfg } as any, 30_000); set({ view: 'arena' }); }
      catch (e) { fail(e); }
    },

    async control(type) { try { await client!.request({ type: `match.${type}` } as any, 30_000); } catch (e) { fail(e); } },
    async resign(color) { try { await client!.request({ type: 'match.resign', ...(color ? { color } : {}) } as any); } catch (e) { fail(e); } },
    async humanMove(move) { try { await client!.request({ type: 'match.humanMove', move } as any); } catch (e) { fail(e); } },
    async startSeries(total) {
      const s = get().setup;
      if (s.white.kind !== 'agent' || s.black.kind !== 'agent') return fail(new Error('Series need two AI agents.'));
      set({ series: { total, a: s.white, b: s.black, settings: s.settings, scoreA: 0, scoreB: 0, played: 0, matchIds: [], status: 'running' }, error: undefined, notice: undefined });
      await startNext();
    },
    cancelSeries() { const sr = get().series; if (sr) set({ series: { ...sr, status: 'cancelled', message: 'Series cancelled.' } }); },

    async deleteRecord(id) { await matchStore.remove(id); set({ records: await matchStore.all() }); },
    clearNotice() { set({ notice: undefined }); },
    dismissError() { set({ error: undefined }); },
  };
});

export const isTerminal = (s: MatchSnapshot | null) => !!s && (s.phase === 'FINISHED' || s.phase === 'STOPPED');
export const findModel = (agents: AdapterInfo[], adapterId: string, modelId: string): ModelInfo | undefined => agents.find((a) => a.id === adapterId)?.models.find((m) => m.id === modelId);
