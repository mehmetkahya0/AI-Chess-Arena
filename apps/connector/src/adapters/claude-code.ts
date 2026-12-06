import { AgentError, MOVE_JSON_SCHEMA, type AgentMoveResult, type AvailabilityResult, type DetectionResult, type MoveRequest } from '@arena/agent-protocol';
import type { AgentCapabilities, ModelInfo } from '@arena/shared';
import { isCmdShim, resolveExecutable, runProcess, scrubbedEnv, type Launcher } from '../process/runner.js';
import { AdapterBase, sandboxCwd } from './base.js';
import { assertRunOk } from './cli-helpers.js';

/** Documented `--model` aliases of the Claude Code CLI (`claude --help`). Real resolution is reported after a test run. */
const ALIASES: { id: string; name: string }[] = [
  { id: 'opus', name: 'Claude Opus (latest)' },
  { id: 'sonnet', name: 'Claude Sonnet (latest)' },
  { id: 'haiku', name: 'Claude Haiku (latest)' },
];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// Credentials that would flip the CLI from the user's subscription login to API-key billing.
const DROP_ENV = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];

export class ClaudeCodeAdapter extends AdapterBase {
  readonly id = 'claude-code';
  readonly name = 'Claude Code';
  readonly provider = 'Anthropic';
  readonly executionMethod = 'claude -p (CLI, existing login)';
  constructor(private launcher: Launcher | null = null) {
    super();
  }

  private getLauncher(): Launcher | null {
    if (this.launcher) return this.launcher;
    const p = resolveExecutable('claude');
    return p ? { command: p } : null;
  }

  detect(): Promise<DetectionResult> {
    return this.memo('detect', 10_000, async () => {
      const l = this.getLauncher();
      if (!l) return { installed: false, authenticated: false, detail: 'The `claude` command was not found on PATH. Install Claude Code and log in with `claude`.' };
      const env = scrubbedEnv(DROP_ENV);
      let version: string | undefined;
      try {
        const v = await runProcess({ launcher: l, args: ['--version'], timeoutMs: 15_000, env, cwd: sandboxCwd() });
        version = v.stdout.trim().split('\n')[0] || undefined;
      } catch (e) {
        return { installed: false, authenticated: false, detail: `Could not execute claude: ${(e as Error).message}` };
      }
      try {
        const a = await runProcess({ launcher: l, args: ['auth', 'status'], timeoutMs: 20_000, env, cwd: sandboxCwd() });
        const j = JSON.parse(a.stdout) as { loggedIn?: boolean; authMethod?: string };
        if (j.loggedIn) return { installed: true, version, authenticated: true, detail: `Logged in (${j.authMethod ?? 'existing login'}).` };
        return { installed: true, version, authenticated: false, detail: 'Claude Code is installed but not logged in. Run `claude` and sign in.' };
      } catch {
        return { installed: true, version, authenticated: 'unknown', detail: 'Installed; login state could not be determined (a test run will tell).' };
      }
    });
  }

  getCapabilities(): AgentCapabilities {
    return { reasoningEfforts: EFFORTS, maxOutputTokens: false, structuredOutput: true, cancellation: true };
  }

  async checkAvailability(): Promise<AvailabilityResult> {
    const d = await this.detect();
    if (!d.installed) return { status: 'not-installed', detail: d.detail };
    if (d.authenticated === false) return { status: 'not-authenticated', detail: d.detail };
    return { status: 'ready', detail: d.detail };
  }

  async listModels(): Promise<ModelInfo[]> {
    const a = await this.checkAvailability();
    return ALIASES.map((m) => ({
      id: m.id,
      displayName: m.name,
      provider: this.provider,
      adapterId: this.id,
      executionMethod: this.executionMethod,
      available: a.status === 'ready',
      verification: 'unverified',
      capabilities: { structuredOutput: true, cancellation: true, reasoningControls: true },
      details: { source: 'documented --model alias' },
    }));
  }

  protected async run(req: MoveRequest, signal: AbortSignal): Promise<AgentMoveResult> {
    const l = this.getLauncher();
    if (!l) throw new AgentError('unavailable', 'Claude Code is not installed.');
    const shim = isCmdShim(l.command);
    const args = ['-p', '--output-format', 'json', '--model', req.config.modelId, '--tools', '', '--no-session-persistence', '--disable-slash-commands', '--strict-mcp-config', '--setting-sources', ''];
    if (req.config.thinkingEffort && EFFORTS.includes(req.config.thinkingEffort)) args.push('--effort', req.config.thinkingEffort);
    let stdin = req.prompt;
    if (shim) stdin = `${req.system}\n\n${req.prompt}`; // .cmd shims cannot carry JSON/quoted args safely
    else args.push('--system-prompt', req.system, '--json-schema', JSON.stringify(MOVE_JSON_SCHEMA));
    const r = await runProcess({ launcher: l, args, stdin, cwd: sandboxCwd(), timeoutMs: req.config.timeoutMs, signal, env: scrubbedEnv(DROP_ENV) });
    const out = assertRunOk(r, req.config.timeoutMs);
    let j: { is_error?: boolean; result?: string; structured_output?: unknown; modelUsage?: Record<string, unknown> };
    try {
      j = JSON.parse(out);
    } catch {
      throw new AgentError('process', 'Claude Code returned output that is not valid JSON.');
    }
    if (j.is_error) {
      const msg = String(j.result ?? 'unknown error');
      throw new AgentError(/login|auth|401|credential/i.test(msg) ? 'auth' : 'process', `Claude Code error: ${msg.slice(0, 300)}`);
    }
    const rawText = j.structured_output ? JSON.stringify(j.structured_output) : String(j.result ?? '');
    if (!rawText.trim()) throw new AgentError('empty-response', 'Claude Code returned an empty response.');
    return { requestId: req.requestId, rawText, durationMs: r.durationMs, meta: { resolvedModel: Object.keys(j.modelUsage ?? {})[0] ?? '' } };
  }
}
