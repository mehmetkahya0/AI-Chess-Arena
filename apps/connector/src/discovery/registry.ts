import type { AgentRuntimeConfig, ChessAgentAdapter, TestResult } from '@arena/agent-protocol';
import type { AdapterInfo, ModelInfo, Verification } from '@arena/shared';

interface VerifEntry { verification: Verification; detail: string; resolved?: string }

/** Registry of allowlisted adapters + discovery cache + verification state (in memory only). */
export class AgentManager {
  private adapters = new Map<string, ChessAgentAdapter>();
  private verif = new Map<string, VerifEntry>();
  private cache: AdapterInfo[] = [];
  private testing = new Set<string>();

  constructor(adapters: ChessAgentAdapter[]) {
    for (const a of adapters) this.adapters.set(a.id, a);
  }

  has(id: string) { return this.adapters.has(id); }
  get(id: string) { return this.adapters.get(id); }
  ids() { return [...this.adapters.keys()]; }
  getCached() { return this.cache; }

  async discover(): Promise<AdapterInfo[]> {
    const infos = await Promise.all([...this.adapters.values()].map((a) => this.discoverOne(a)));
    this.cache = infos;
    return infos;
  }

  private async discoverOne(a: ChessAgentAdapter): Promise<AdapterInfo> {
    const base = { id: a.id, name: a.name, provider: a.provider, executionMethod: a.executionMethod, capabilities: a.getCapabilities(), simulation: a.simulation };
    try {
      const d = await a.detect();
      const av = await a.checkAvailability();
      let models: ModelInfo[] = [];
      if (av.status === 'ready') {
        models = await a.listModels();
        models = models.map((m) => {
          const v = this.verif.get(`${a.id}\u0000${m.id}`);
          return v ? { ...m, verification: v.verification, verificationDetail: v.detail, details: v.resolved ? { ...m.details, resolvedModel: v.resolved } : m.details } : m;
        });
      }
      return { ...base, status: av.status, installed: d.installed, authenticated: d.authenticated, version: d.version, detail: av.detail, models };
    } catch (e) {
      return { ...base, status: 'error', installed: false, authenticated: 'unknown', detail: `Discovery failed: ${(e as Error).message}`, models: [] };
    }
  }

  findModel(adapterId: string, modelId: string): ModelInfo | undefined {
    return this.cache.find((a) => a.id === adapterId)?.models.find((m) => m.id === modelId);
  }

  isVerified(adapterId: string, modelId: string): boolean {
    return this.verif.get(`${adapterId}\u0000${modelId}`)?.verification === 'verified';
  }

  async test(adapterId: string, config: AgentRuntimeConfig): Promise<TestResult> {
    const a = this.adapters.get(adapterId);
    if (!a) throw new Error('Unknown adapter');
    const key = `${adapterId}\u0000${config.modelId}`;
    if (this.testing.has(key)) return { ok: false, durationMs: 0, detail: 'A test for this model is already running.' };
    this.testing.add(key);
    try {
      if (!this.findModel(adapterId, config.modelId)) await this.discover();
      const m = this.findModel(adapterId, config.modelId);
      if (!m) {
        const r: TestResult = { ok: false, durationMs: 0, detail: 'Model is not in the adapter’s discovered list.' };
        return r;
      }
      let res: TestResult;
      try {
        await a.initialize(config);
        res = await a.testModel(config);
      } catch (e) {
        res = { ok: false, durationMs: 0, detail: (e as Error).message };
      }
      this.verif.set(key, { verification: res.ok ? 'verified' : 'failed', detail: res.detail, resolved: res.resolvedModel });
      await this.discover();
      return res;
    } finally {
      this.testing.delete(key);
    }
  }
}
