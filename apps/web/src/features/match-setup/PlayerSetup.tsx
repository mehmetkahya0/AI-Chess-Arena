import type { AdapterInfo, Color, ModelInfo, PlayerConfig } from '@arena/shared';
import { DEFAULT_AGENT_TIMEOUT_MS } from '@arena/shared';
import { Badge, Button, Card, CardTitle, Field, Input, Select, Spinner, Textarea } from '../../components/ui';
import { findModel, useStore } from '../../store';

const statusLabel: Record<AdapterInfo['status'], string> = {
  ready: 'ready', 'not-installed': 'not installed', 'not-authenticated': 'not logged in', 'not-running': 'not running', unsupported: 'unsupported', error: 'error',
};

export const verifLabel = (m: ModelInfo) => (m.verification === 'verified' ? '✓ verified' : m.verification === 'failed' ? '✕ test failed' : m.available ? 'not tested' : 'unavailable');

export function PlayerSetup({ color }: { color: Color }) {
  const { agents, setup, setSetup, testModel, testing } = useStore();
  const cfg = setup[color];
  const update = (p: Partial<PlayerConfig> & Record<string, unknown>) => setSetup((s) => ({ ...s, [color]: { ...s[color], ...p } as PlayerConfig }));

  const kindSwitch = (
    <div className="inline-flex rounded-md border border-line-strong p-0.5 text-xs">
      {(['agent', 'human'] as const).map((k) => (
        <button key={k} onClick={() => setSetup((s) => ({ ...s, [color]: k === 'human' ? { kind: 'human', name: 'You' } : { kind: 'agent', adapterId: '', modelId: '', timeoutMs: DEFAULT_AGENT_TIMEOUT_MS, customInstructions: '' } }))}
          className={`cursor-pointer rounded px-2.5 py-1 ${cfg.kind === k ? 'bg-raised text-ink' : 'text-muted hover:text-ink'}`}>{k === 'agent' ? 'AI agent' : 'Human'}</button>
      ))}
    </div>
  );

  if (cfg.kind === 'human') {
    return (
      <Card>
        <CardTitle right={kindSwitch}>{color === 'white' ? '○ White' : '● Black'}</CardTitle>
        <div className="p-4 pt-1"><Field label="Display name"><Input value={cfg.name ?? ''} onChange={(e) => update({ name: e.target.value })} maxLength={40} /></Field>
          <p className="mt-3 text-xs text-muted">You will move pieces on the board. Every move is validated by the connector.</p></div>
      </Card>
    );
  }

  const adapter = agents.find((a) => a.id === cfg.adapterId);
  const model = findModel(agents, cfg.adapterId, cfg.modelId);
  const key = `${cfg.adapterId}|${cfg.modelId}`;
  const busy = testing[key];

  return (
    <Card>
      <CardTitle right={kindSwitch}>{color === 'white' ? '○ White' : '● Black'}</CardTitle>
      <div className="space-y-3 p-4 pt-1">
        <Field label="Agent">
          <Select value={cfg.adapterId} onChange={(e) => update({ adapterId: e.target.value, modelId: '', thinkingEffort: undefined, maxOutputTokens: undefined })}>
            <option value="">Select an agent…</option>
            {agents.map((a) => <option key={a.id} value={a.id} disabled={a.status !== 'ready'}>{a.name} — {statusLabel[a.status]}{a.simulation ? ' (simulation)' : ''}</option>)}
          </Select>
        </Field>
        {adapter && adapter.status !== 'ready' && <p className="text-xs text-warn">{adapter.detail}</p>}

        <Field label="Model">
          <Select value={cfg.modelId} disabled={!adapter || adapter.status !== 'ready'} onChange={(e) => update({ modelId: e.target.value })}>
            <option value="">{adapter ? `Select a model (${adapter.models.length})…` : 'Select an agent first'}</option>
            {adapter?.models.map((m) => <option key={m.id} value={m.id} disabled={!m.available}>{m.displayName} — {verifLabel(m)}</option>)}
          </Select>
        </Field>

        {adapter && model && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              <Badge>{model.provider}</Badge>
              <Badge title="How the connector talks to this model">{model.executionMethod}</Badge>
              {model.capabilities.cancellation && <Badge>cancellable</Badge>}
              {model.simulation && <Badge tone="warn">simulation — not an AI</Badge>}
              {Object.entries(model.details ?? {}).map(([k, v]) => <Badge key={k} title={k}>{k}: {v}</Badge>)}
            </div>

            {adapter.capabilities.reasoningEfforts && (
              <Field label="Thinking effort" hint="Passed to the tool as its documented effort setting.">
                <Select value={cfg.thinkingEffort ?? ''} onChange={(e) => update({ thinkingEffort: e.target.value || undefined })}>
                  <option value="">Tool default</option>
                  {adapter.capabilities.reasoningEfforts.map((e) => <option key={e}>{e}</option>)}
                </Select>
              </Field>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Time limit per move (s)">
                <Input type="number" min={5} max={1800} value={Math.round(cfg.timeoutMs / 1000)} onChange={(e) => update({ timeoutMs: Math.max(1, Number(e.target.value)) * 1000 })} />
              </Field>
              {adapter.capabilities.maxOutputTokens && (
                <Field label="Max output tokens">
                  <Input type="number" min={64} max={65536} value={cfg.maxOutputTokens ?? ''} placeholder="default" onChange={(e) => update({ maxOutputTokens: e.target.value ? Number(e.target.value) : undefined })} />
                </Field>
              )}
            </div>
            <Field label="Custom instructions" hint="Added to this player's prompt only (e.g. “play solid, avoid early queen moves”).">
              <Textarea rows={2} maxLength={2000} value={cfg.customInstructions} onChange={(e) => update({ customInstructions: e.target.value })} />
            </Field>

            <div className="flex items-start gap-3 rounded-md border border-line bg-bg p-3">
              <Button size="sm" variant={model.verification === 'verified' ? 'default' : 'primary'} disabled={busy || !model.available} onClick={() => void testModel(cfg.adapterId, cfg.modelId, cfg.thinkingEffort)}>
                {busy ? <><Spinner /> Testing…</> : model.verification === 'verified' ? 'Re-test' : 'Test connection'}
              </Button>
              <div className="min-w-0 text-xs">
                <div className={model.verification === 'verified' ? 'text-good' : model.verification === 'failed' ? 'text-bad' : 'text-muted'}>
                  {busy ? 'Sending a real request — this can take a while for large models…' : model.verification === 'verified' ? 'Verified: a real request returned a legal move.' : model.verification === 'failed' ? 'Test failed.' : 'Not tested yet. A model is only usable after it answers a real test request.'}
                </div>
                {model.verificationDetail && !busy && <div className="mt-0.5 break-words text-faint">{model.verificationDetail}</div>}
                {model.details?.resolvedModel && <div className="mt-0.5 text-faint">Resolved to <span className="num">{model.details.resolvedModel}</span></div>}
              </div>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

