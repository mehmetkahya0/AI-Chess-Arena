import { AgentError, type AgentMoveResult, type AvailabilityResult, type DetectionResult, type MoveRequest } from '@arena/agent-protocol';
import { MODEL_ID_PATTERN, type AgentCapabilities, type ModelInfo } from '@arena/shared';
import { resolveExecutable, runProcess, type Launcher } from '../process/runner.js';
import { AdapterBase, sandboxCwd } from './base.js';
import { assertRunOk } from './cli-helpers.js';

export class OpenCodeAdapter extends AdapterBase {
  readonly id = 'opencode';
  readonly name = 'OpenCode';
  readonly provider = 'OpenCode';
  readonly executionMethod = 'opencode run (CLI)';
  constructor(private launcher: Launcher | null = null) {
    super();
  }
  private getLauncher(): Launcher | null {
    if (this.launcher) return this.launcher;
    const p = resolveExecutable('opencode');
    return p ? { command: p } : null;
  }

  detect(): Promise<DetectionResult> {
    return this.memo('detect', 10_000, async () => {
      const l = this.getLauncher();
      if (!l) return { installed: false, authenticated: false, detail: 'The `opencode` command was not found on PATH.' };
      try {
        const v = await runProcess({ launcher: l, args: ['--version'], timeoutMs: 20_000, cwd: sandboxCwd() });
        const version = v.stdout.trim().split('\n')[0] || undefined;
        const a = await runProcess({ launcher: l, args: ['auth', 'list'], timeoutMs: 20_000, cwd: sandboxCwd() });
        const none = /no authenticated/i.test(a.stdout + a.stderr);
        return {
          installed: true,
          version,
          authenticated: !none,
          detail: none
            ? 'No provider is authenticated in OpenCode; only models that need no credentials (e.g. its built-in free tier) can run.'
            : 'OpenCode has configured provider credentials. Which models actually run is confirmed by a test request.',
        };
      } catch (e) {
        return { installed: false, authenticated: false, detail: `Could not execute opencode: ${(e as Error).message}` };
      }
    });
  }

  getCapabilities(): AgentCapabilities {
    return { maxOutputTokens: false, structuredOutput: false, cancellation: true };
  }

  async checkAvailability(): Promise<AvailabilityResult> {
    const d = await this.detect();
    return d.installed ? { status: 'ready', detail: d.detail } : { status: 'not-installed', detail: d.detail };
  }

  async listModels(): Promise<ModelInfo[]> {
    const l = this.getLauncher();
    if (!l) return [];
    return this.memo('models', 30_000, async () => {
      const r = await runProcess({ launcher: l, args: ['models'], timeoutMs: 30_000, cwd: sandboxCwd() });
      const ids = r.stdout
        .split('\n')
        .map((s) => s.trim())
        .filter((s) => s.includes('/') && MODEL_ID_PATTERN.test(s))
        .slice(0, 400);
      return ids.map((id) => {
        const [provider, ...rest] = id.split('/');
        return {
          id,
          displayName: rest.join('/'),
          provider,
          adapterId: this.id,
          executionMethod: this.executionMethod,
          available: true,
          verification: 'unverified' as const,
          capabilities: { structuredOutput: false, cancellation: true, reasoningControls: false },
          details: { listedBy: '`opencode models`' },
        };
      });
    });
  }

  protected async run(req: MoveRequest, signal: AbortSignal): Promise<AgentMoveResult> {
    const l = this.getLauncher();
    if (!l) throw new AgentError('unavailable', 'OpenCode is not installed.');
    if (!MODEL_ID_PATTERN.test(req.config.modelId)) throw new AgentError('unavailable', 'Invalid model id.');
    const r = await runProcess({
      launcher: l,
      args: ['run', '--format', 'json', '-m', req.config.modelId],
      stdin: `${req.system}\n\n${req.prompt}`,
      cwd: sandboxCwd(),
      timeoutMs: req.config.timeoutMs,
      signal,
    });
    const out = assertRunOk(r, req.config.timeoutMs);
    const texts: string[] = [];
    let errorMsg = '';
    for (const line of out.split('\n')) {
      if (!line.trim().startsWith('{')) continue;
      try {
        const ev = JSON.parse(line) as { type?: string; part?: { text?: string }; error?: { message?: string; data?: { message?: string } } };
        if (ev.type === 'text' && ev.part?.text) texts.push(ev.part.text);
        if (ev.type === 'error') errorMsg = ev.error?.data?.message ?? ev.error?.message ?? 'unknown error';
      } catch {
        /* ignore non-JSON lines */
      }
    }
    if (errorMsg && texts.length === 0) throw new AgentError(/auth|credential|api key/i.test(errorMsg) ? 'auth' : 'process', `OpenCode error: ${errorMsg.slice(0, 300)}`);
    const rawText = texts.join('');
    if (!rawText.trim()) throw new AgentError('empty-response', 'OpenCode returned no text.');
    return { requestId: req.requestId, rawText, durationMs: r.durationMs };
  }
}
