import { AgentError } from '@arena/agent-protocol';
import { classifyProcessFailure } from './base.js';
import type { RunResult } from '../process/runner.js';

/** Throws the right AgentError for abnormal process endings; returns stdout otherwise. */
export function assertRunOk(r: RunResult, timeoutMs: number): string {
  if (r.aborted) throw new AgentError('cancelled', 'Request cancelled.');
  if (r.timedOut) throw new AgentError('timeout', `Timed out after ${Math.round(timeoutMs / 1000)}s.`);
  if (r.truncated) throw new AgentError('output-too-large', 'Process output exceeded the size limit and was terminated.');
  if (r.exitCode !== 0) throw classifyProcessFailure(r.stderr, r.stdout);
  return r.stdout;
}
