import { AgentError, type AgentMoveResult, type AvailabilityResult, type DetectionResult, type MoveRequest } from '@arena/agent-protocol';
import { MODEL_ID_PATTERN, type AgentCapabilities, type ModelInfo } from '@arena/shared';
import { runProcess, type Launcher } from '../process/runner.js';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { AdapterBase, sandboxCwd } from './base.js';
import { assertRunOk } from './cli-helpers.js';

const TOS_NOTE =
  'Opt-in only: Google has not published a clear answer on whether third-party tools may launch the `agy` CLI with a consumer login (see the Antigravity Additional Terms). Enable with --enable-antigravity only after you have checked the terms yourself.';

/** Google Antigravity CLI (`agy`), documented headless mode: `agy -p <prompt> --output-format json --model <slug>`. */
export class AntigravityAdapter extends AdapterBase {
  readonly id = 'antigravity';
  readonly name = 'Google Antigravity';
  readonly provider = 'Google';
  readonly executionMethod = 'agy -p (CLI, existing login)';
  constructor(private enabled: boolean, private launcher: Launcher | null = null) {
    super();
  }
  private getLauncher(): Launcher | null {
    if (this.launcher) return this.launcher;
    const local = process.env.LOCALAPPDATA;
    const candidates = [local ? join(local, 'agy', 'bin', 'agy.exe') : '', join(process.env.HOME ?? '', '.local', 'bin', 'agy')].filter(Boolean);
    const p = candidates.find((c) => existsSync(c));
    return p ? { command: p } : null;
  }
  detect(): Promise<DetectionResult> {
    return this.memo('detect', 10_000, async () => {
      if (!this.enabled) return { installed: !!this.getLauncher(), authenticated: 'unknown', detail: TOS_NOTE };
      const l = this.getLauncher();
      if (!l) return { installed: false, authenticated: false, detail: 'The `agy` CLI was not found.' };
      try {
        const v = await runProcess({ launcher: l, args: ['--version'], timeoutMs: 15_000, cwd: sandboxCwd() });
        return { installed: true, version: v.stdout.trim().split('\n')[0], authenticated: 'unknown', detail: 'agy found. Authentication is checked by a test request (log in once with an interactive `agy` session).' };
      } catch (e) {
        return { installed: false, authenticated: false, detail: `Could not execute agy: ${(e as Error).message}` };
      }
    });
  }
  getCapabilities(): AgentCapabilities {
    return { reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'], maxOutputTokens: false, structuredOutput: false, cancellation: true };
  }
  async checkAvailability(): Promise<AvailabilityResult> {
    const d = await this.detect();
    if (!this.enabled) return { status: 'unsupported', detail: d.detail };
    return d.installed ? { status: 'ready', detail: d.detail } : { status: 'not-installed', detail: d.detail };
  }
  async listModels(): Promise<ModelInfo[]> {
    const l = this.getLauncher();
    if (!this.enabled || !l) return [];
    return this.memo('models', 60_000, async () => {
      const r = await runProcess({ launcher: l, args: ['models'], timeoutMs: 40_000, cwd: sandboxCwd() });
      const ids = r.stdout.split('\n').map((s) => s.trim().split(/\s+/)[0]).filter((s) => s && MODEL_ID_PATTERN.test(s) && /[a-z]/.test(s) && !/^(fetching|error)/i.test(s));
      return ids.slice(0, 100).map((id) => ({
        id,
        displayName: id,
        provider: this.provider,
        adapterId: this.id,
        executionMethod: this.executionMethod,
        available: true,
        verification: 'unverified' as const,
        capabilities: { structuredOutput: false, cancellation: true, reasoningControls: true },
        details: { listedBy: '`agy models`' },
      }));
    });
  }
  protected async run(req: MoveRequest, signal: AbortSignal): Promise<AgentMoveResult> {
    const l = this.getLauncher();
    if (!this.enabled || !l) throw new AgentError('unavailable', 'Antigravity integration is not enabled.');
    if (!MODEL_ID_PATTERN.test(req.config.modelId)) throw new AgentError('unavailable', 'Invalid model id.');
    const args = ['-p', `${req.system}\n\n${req.prompt}`, '--output-format', 'json', '--model', req.config.modelId];
    if (req.config.thinkingEffort) args.push('--effort', req.config.thinkingEffort);
    const r = await runProcess({ launcher: l, args, cwd: sandboxCwd(), timeoutMs: req.config.timeoutMs, signal });
    const out = assertRunOk(r, req.config.timeoutMs);
    let j: { status?: string; response?: string; error?: string };
    try {
      j = JSON.parse(out);
    } catch {
      throw new AgentError('process', 'agy returned output that is not valid JSON.');
    }
    if (j.status !== 'SUCCESS') throw new AgentError(/auth/i.test(j.error ?? '') ? 'auth' : 'process', `agy: ${j.status ?? 'ERROR'} ${j.error ?? ''}`.trim());
    if (!j.response?.trim()) throw new AgentError('empty-response', 'agy returned an empty response.');
    return { requestId: req.requestId, rawText: j.response, durationMs: r.durationMs };
  }
}
