import { AgentError, type AgentMoveResult, type AvailabilityResult, type DetectionResult, type MoveRequest } from '@arena/agent-protocol';
import type { AgentCapabilities, ModelInfo } from '@arena/shared';
import { AdapterBase } from './base.js';

const MODELS = [
  { id: 'random', name: 'SIMULATION · random legal mover' },
  { id: 'flaky', name: 'SIMULATION · flaky (sometimes illegal/garbled)' },
  { id: 'slow', name: 'SIMULATION · slow random mover (~3s)' },
];

/** Only registered when the connector is started with --simulation. Never plays "real" matches. */
export class SimulationAdapter extends AdapterBase {
  readonly id = 'simulation';
  readonly name = 'Simulation (test agents)';
  readonly provider = 'Built-in simulator';
  readonly executionMethod = 'in-process simulator — NOT an AI model';
  readonly simulation = true;
  async detect(): Promise<DetectionResult> {
    return { installed: true, authenticated: true, detail: 'Simulation mode: built-in test agents, not real AI models.' };
  }
  getCapabilities(): AgentCapabilities {
    return { maxOutputTokens: false, structuredOutput: false, cancellation: true };
  }
  async checkAvailability(): Promise<AvailabilityResult> {
    return { status: 'ready', detail: 'Simulation mode: results do not measure any real model.' };
  }
  async listModels(): Promise<ModelInfo[]> {
    return MODELS.map((m) => ({
      id: m.id, displayName: m.name, provider: this.provider, adapterId: this.id, executionMethod: this.executionMethod,
      available: true, verification: 'unverified' as const, simulation: true,
      capabilities: { cancellation: true },
    }));
  }
  protected run(req: MoveRequest, signal: AbortSignal): Promise<AgentMoveResult> {
    const delay = req.config.modelId === 'slow' ? 3000 : 150 + Math.random() * 250;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        const moves = req.legalMovesUci;
        let move = moves[Math.floor(Math.random() * moves.length)];
        let raw = JSON.stringify({ move, explanation: 'Simulated random move.' });
        if (req.config.modelId === 'flaky' && req.attempt === 0) {
          const r = Math.random();
          if (r < 0.25) raw = JSON.stringify({ move: 'a1a8', explanation: 'Simulated illegal move.' });
          else if (r < 0.4) raw = 'I think I will play something aggressive.';
        }
        resolve({ requestId: req.requestId, rawText: raw, durationMs: delay });
      }, delay);
      signal.addEventListener('abort', () => { clearTimeout(t); reject(new AgentError('cancelled', 'Cancelled')); }, { once: true });
    });
  }
}
