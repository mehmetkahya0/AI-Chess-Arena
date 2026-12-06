import { AgentError, MOVE_JSON_SCHEMA, type AgentMoveResult, type AvailabilityResult, type DetectionResult, type MoveRequest } from '@arena/agent-protocol';
import type { AgentCapabilities, ModelInfo } from '@arena/shared';
import { resolveExecutable } from '../process/runner.js';
import { AdapterBase } from './base.js';
import { assertLoopbackUrl, fetchJson } from './http-helpers.js';

interface Tags { models?: { name: string; size?: number; details?: { family?: string; parameter_size?: string; quantization_level?: string } }[] }

export class OllamaAdapter extends AdapterBase {
  readonly id = 'ollama';
  readonly name = 'Ollama';
  readonly provider = 'Ollama (local)';
  readonly executionMethod = 'Ollama HTTP API (localhost:11434)';
  private base: string;
  constructor(baseUrl = process.env.ARENA_OLLAMA_URL ?? 'http://127.0.0.1:11434') {
    super();
    this.base = assertLoopbackUrl(baseUrl);
  }

  detect(): Promise<DetectionResult> {
    return this.memo('detect', 3000, async () => {
      try {
        const v = await fetchJson<{ version?: string }>(`${this.base}/api/version`, { timeoutMs: 2500 });
        return { installed: true, running: true, version: v.version, authenticated: true, detail: 'Ollama is running locally. No credentials needed.' };
      } catch {
        const installed = !!resolveExecutable('ollama');
        return {
          installed,
          running: false,
          authenticated: true,
          detail: installed ? 'Ollama is installed but its server is not running. Start it with `ollama serve`.' : 'Ollama was not found. Install it from ollama.com.',
        };
      }
    });
  }
  getCapabilities(): AgentCapabilities {
    return { maxOutputTokens: true, structuredOutput: true, cancellation: true };
  }
  async checkAvailability(): Promise<AvailabilityResult> {
    const d = await this.detect();
    if (d.running) return { status: 'ready', detail: d.detail };
    return { status: d.installed ? 'not-running' : 'not-installed', detail: d.detail };
  }
  async listModels(): Promise<ModelInfo[]> {
    const d = await this.detect();
    if (!d.running) return [];
    const t = await fetchJson<Tags>(`${this.base}/api/tags`, { timeoutMs: 5000 });
    return (t.models ?? []).map((m) => ({
      id: m.name,
      displayName: m.name,
      provider: this.provider,
      adapterId: this.id,
      executionMethod: this.executionMethod,
      available: true,
      verification: 'unverified' as const,
      capabilities: { structuredOutput: true, cancellation: true, reasoningControls: false },
      details: {
        ...(m.details?.parameter_size ? { parameters: m.details.parameter_size } : {}),
        ...(m.details?.quantization_level ? { quantization: m.details.quantization_level } : {}),
        ...(m.details?.family ? { family: m.details.family } : {}),
        ...(m.size ? { size: `${(m.size / 1e9).toFixed(1)} GB` } : {}),
      },
    }));
  }
  protected async run(req: MoveRequest, signal: AbortSignal): Promise<AgentMoveResult> {
    const t0 = Date.now();
    const body = {
      model: req.config.modelId,
      stream: false,
      format: MOVE_JSON_SCHEMA,
      messages: [
        { role: 'system', content: req.system },
        { role: 'user', content: req.prompt },
      ],
      options: { temperature: 0.2, ...(req.config.maxOutputTokens ? { num_predict: req.config.maxOutputTokens } : {}) },
    };
    const r = await fetchJson<{ message?: { content?: string }; error?: string }>(`${this.base}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      timeoutMs: req.config.timeoutMs,
      signal,
    });
    if (r.error) throw new AgentError('process', `Ollama: ${r.error}`);
    const text = r.message?.content ?? '';
    if (!text.trim()) throw new AgentError('empty-response', 'Ollama returned an empty message.');
    return { requestId: req.requestId, rawText: text, durationMs: Date.now() - t0 };
  }
}
