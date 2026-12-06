import { randomUUID } from 'node:crypto';
import { validateFen } from '@arena/chess-engine';
import { MatchManager, type PlayerRuntime } from '@arena/match-engine';
import type { MatchConfig, MatchEvent, MatchRecord, MatchSnapshot, PlayerConfig, PlayerMeta } from '@arena/shared';
import type { AgentManager } from '../discovery/registry.js';

export class MatchError extends Error {}

/** Owns the single active match of this connector and fans events out to authenticated clients. */
export class MatchService {
  current: MatchManager | null = null;
  pendingRecord: MatchRecord | null = null;
  constructor(
    private agents: AgentManager,
    private simulationMode: boolean,
    private broadcast: (event: MatchEvent, snapshot: MatchSnapshot) => void,
  ) {}

  private buildPlayer(cfg: PlayerConfig): PlayerRuntime {
    if (cfg.kind === 'human') {
      return { kind: 'human', meta: { kind: 'human', adapterId: 'human', modelId: 'human', displayName: cfg.name?.trim() || 'Human', provider: 'You', executionMethod: 'manual' } };
    }
    const adapter = this.agents.get(cfg.adapterId);
    if (!adapter) throw new MatchError(`Unknown agent "${cfg.adapterId}".`);
    const model = this.agents.findModel(cfg.adapterId, cfg.modelId);
    if (!model) throw new MatchError(`Model "${cfg.modelId}" is not in the discovered model list of ${adapter.name}. Refresh and try again.`);
    if (!model.available) throw new MatchError(`${model.displayName} is not available.`);
    if (!adapter.simulation && !this.agents.isVerified(cfg.adapterId, cfg.modelId))
      throw new MatchError(`${model.displayName} has not passed a connection test. Run the test first.`);
    if (cfg.thinkingEffort && !adapter.getCapabilities().reasoningEfforts?.includes(cfg.thinkingEffort)) throw new MatchError(`${adapter.name} does not support thinking effort "${cfg.thinkingEffort}".`);
    if (cfg.maxOutputTokens && !adapter.getCapabilities().maxOutputTokens) throw new MatchError(`${adapter.name} does not support a max output token limit.`);
    const meta: PlayerMeta = {
      kind: 'agent', adapterId: adapter.id, modelId: model.id, displayName: model.displayName, provider: model.provider,
      executionMethod: model.executionMethod, thinkingEffort: cfg.thinkingEffort, simulation: adapter.simulation,
    };
    return { kind: 'agent', adapter, config: cfg, meta };
  }

  async start(config: MatchConfig): Promise<string> {
    if (this.current && !this.current.isTerminal()) throw new MatchError('A match is already running.');
    if (config.settings.startingFen) {
      const v = validateFen(config.settings.startingFen);
      if (!v.ok) throw new MatchError(`Invalid starting FEN: ${v.error}`);
    }
    const white = this.buildPlayer(config.players.white);
    const black = this.buildPlayer(config.players.black);
    if (white.kind === 'human' && black.kind === 'human') throw new MatchError('At least one player must be an AI agent.');
    const id = randomUUID();
    const m = new MatchManager({ id, config, players: { white, black }, simulation: [white, black].some((p) => p.meta.simulation) });
    m.subscribe((ev, snap) => {
      this.broadcast(ev, snap);
      if ((ev.type === 'match.finished' || ev.type === 'match.stopped') && m.isTerminal()) this.pendingRecord = m.getRecord();
    });
    this.current = m;
    this.pendingRecord = null;
    void m.start();
    return id;
  }

  need(): MatchManager {
    if (!this.current) throw new MatchError('No active match.');
    return this.current;
  }

  ack(matchId: string) {
    if (this.pendingRecord?.id === matchId) this.pendingRecord = null;
  }

  stateFor() {
    return { snapshot: this.current?.getSnapshot() ?? null, events: this.current?.getEvents() ?? [], record: this.pendingRecord };
  }
}
