import type { ChessAgentAdapter } from '@arena/agent-protocol';
import { AntigravityAdapter } from './antigravity.js';
import { ClaudeCodeAdapter } from './claude-code.js';
import { LMStudioAdapter } from './lmstudio.js';
import { OllamaAdapter } from './ollama.js';
import { OpenCodeAdapter } from './opencode.js';
import { SimulationAdapter } from './simulation.js';

export function buildAdapters(opts: { simulation: boolean; enableAntigravity: boolean }): ChessAgentAdapter[] {
  const list: ChessAgentAdapter[] = [new ClaudeCodeAdapter(), new OpenCodeAdapter(), new OllamaAdapter(), new LMStudioAdapter(), new AntigravityAdapter(opts.enableAntigravity)];
  if (opts.simulation) list.unshift(new SimulationAdapter());
  return list;
}
