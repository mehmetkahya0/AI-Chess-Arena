import { AgentError, type AgentMoveResult, type AvailabilityResult, type DetectionResult, type MoveRequest } from '@arena/agent-protocol';
import type { AgentCapabilities, ModelInfo } from '@arena/shared';
import { AdapterBase } from './base.js';
import { assertLoopbackUrl, fetchJson } from './http-helpers.js';

export class LMStudioAdapter extends AdapterBase {
  readonly id = 'lmstudio';
  readonly name = 'LM Studio';
  readonly provider = 'LM Studio (local)';
  readonly executionMethod = 'LM Studio local server (OpenAI-compatible, localhost:1234)';
  private base: string;
  constructor(baseUrl = process.env.ARENA_LMSTUDIO_URL ?? 'http://127.0.0.1:1234') {
    super();
    this.base = assertLoopbackUrl(baseUrl);
  }
  detect(): Promise<DetectionResult> {
    return this.memo('detect', 3000, async () => {
      try {
        await fetchJson(`${this.base}/v1/models`, { timeoutMs: 2500 });
        return { installed: true, running: true, authenticated: true, detail: 'LM Studio local server is running. No credentials needed.' };
      } catch {
        return { installed: false, running: false, authenticated: true, detail: 'LM Studio server not reachable. Open LM Studio and start the local server (Developer tab).' };
      }
    });
  }
  getCapabilities(): AgentCapabilities {
    return { maxOutputTokens: true, structuredOutput: false, cancellation: true };
  }
  async checkAvailability(): Promise<AvailabilityResult> {
    const d = await this.detect();
    return d.running ? { status: 'ready', detail: d.detail } : { status: 'not-running', detail: d.detail };
  }
  async listModels(): Promise<ModelInfo[]> {
    const d = await this.detect();
    if (!d.running) return [];
    const r = await fetchJson<{ data?: { id: string }[] }>(`${this.base}/v1/models`, { timeoutMs: 5000 });
    return (r.data ?? [])
      .filter((m) => !/embed/i.test(m.id))
      .map((m) => ({
        id: m.id,
        displayName: m.id,
        provider: this.provider,
        adapterId: this.id,
        executionMethod: this.executionMethod,
        available: true,
        verification: 'unverified' as const,
        capabilities: { structuredOutput: false, cancellation: true, reasoningControls: false },
      }));
  }
  protected async run(req: MoveRequest, signal: AbortSignal): Promise<AgentMoveResult> {
    const t0 = Date.now();
    const r = await fetchJson<{ choices?: { message?: { content?: string } }[]; error?: { message?: string } | string }>(`${this.base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: req.config.modelId,
        stream: false,
        temperature: 0.2,
        ...(req.config.maxOutputTokens ? { max_tokens: req.config.maxOutputTokens } : {}),
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.prompt },
        ],
      }),
      timeoutMs: req.config.timeoutMs,
      signal,
    });
    if (r.error) throw new AgentError('process', `LM Studio: ${typeof r.error === 'string' ? r.error : r.error.message}`);
    const text = r.choices?.[0]?.message?.content ?? '';
    if (!text.trim()) throw new AgentError('empty-response', 'LM Studio returned an empty message.');
    return { requestId: req.requestId, rawText: text, durationMs: Date.now() - t0 };
  }
}
