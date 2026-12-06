import { useMemo } from 'react';
import { validateFen } from '@arena/chess-engine';
import type { AdapterInfo, PlayerConfig } from '@arena/shared';
import { Badge, Button, Card, CardTitle, Dot, Field, Input, Spinner, Toggle } from '../../components/ui';
import { findModel, isTerminal, useStore } from '../../store';
import { PlayerSetup } from './PlayerSetup';

function problems(p: PlayerConfig, label: string, agents: AdapterInfo[]): string[] {
  if (p.kind === 'human') return [];
  if (!p.adapterId) return [`${label}: choose an agent.`];
  const a = agents.find((x) => x.id === p.adapterId);
  if (!a || a.status !== 'ready') return [`${label}: ${a?.name ?? 'agent'} is not available.`];
  const m = findModel(agents, p.adapterId, p.modelId);
  if (!m) return [`${label}: choose a model.`];
  if (!m.available) return [`${label}: ${m.displayName} is unavailable.`];
  if (!a.simulation && m.verification !== 'verified') return [`${label}: run “Test connection” for ${m.displayName}.`];
  return [];
}

export function SetupPage() {
  const { agents, agentsLoading, refreshAgents, setup, setSetup, startMatch, startSeries, snapshot, setView, conn } = useStore();
  const s = setup.settings;
  const set = (patch: Partial<typeof s>) => setSetup((x) => ({ ...x, settings: { ...x.settings, ...patch } }));
  const fenError = useMemo(() => { const f = s.startingFen?.trim(); if (!f) return null; const v = validateFen(f); return v.ok ? null : v.error; }, [s.startingFen]);
  const live = snapshot && !isTerminal(snapshot);

  const blockers = [
    ...problems(setup.white, 'White', agents),
    ...problems(setup.black, 'Black', agents),
    ...(setup.white.kind === 'human' && setup.black.kind === 'human' ? ['At least one player must be an AI agent.'] : []),
    ...(fenError ? [`Starting FEN: ${fenError}`] : []),
    ...(live ? ['A match is already running.'] : []),
    ...(conn !== 'connected' ? ['Not connected to the connector.'] : []),
  ];

  return (
    <div className="mx-auto max-w-[1180px] space-y-5 p-6 fade-in">
      <div className="flex items-end justify-between">
        <div><h2 className="text-lg font-medium tracking-tight">Match setup</h2><p className="text-xs text-muted">Choose two players. Models run through tools you are already logged into — no API keys.</p></div>
        <Button onClick={() => void refreshAgents()} disabled={agentsLoading}>{agentsLoading ? <Spinner /> : null} Refresh detection</Button>
      </div>

      <Card>
        <CardTitle>Detected integrations</CardTitle>
        <div className="grid gap-px overflow-hidden rounded-b-lg bg-line sm:grid-cols-2 lg:grid-cols-3">
          {agents.length === 0 && <div className="col-span-full bg-panel p-4 text-xs text-muted">Detecting…</div>}
          {agents.map((a) => (
            <div key={a.id} className="bg-panel p-3.5">
              <div className="mb-1 flex items-center gap-2">
                <Dot tone={a.status === 'ready' ? 'good' : a.status === 'unsupported' ? 'idle' : 'warn'} />
                <span className="text-sm">{a.name}</span>
                {a.version && <span className="num text-[11px] text-faint">{a.version.replace(/\(.*\)/, '').trim()}</span>}
                {a.simulation && <Badge tone="warn">simulation</Badge>}
              </div>
              <div className="text-[11px] leading-relaxed text-muted">{a.detail}</div>
              <div className="mt-1.5 flex gap-1.5 text-[11px]">
                <Badge>{a.models.length} model{a.models.length === 1 ? '' : 's'} listed</Badge>
                <Badge tone={a.models.some((m) => m.verification === 'verified') ? 'good' : 'neutral'}>{a.models.filter((m) => m.verification === 'verified').length} verified</Badge>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <PlayerSetup color="white" />
        <PlayerSetup color="black" />
      </div>

      <Card>
        <CardTitle>Game settings</CardTitle>
        <div className="grid gap-x-6 gap-y-4 p-4 pt-1 md:grid-cols-4">
          <Field label="Max moves (each side)"><Input type="number" min={1} max={500} value={s.maxMoves} onChange={(e) => set({ maxMoves: Number(e.target.value) })} /></Field>
          <Field label="Max match duration (min)"><Input type="number" min={1} max={1440} value={Math.round(s.maxMatchDurationMs / 60000)} onChange={(e) => set({ maxMatchDurationMs: Math.max(1, Number(e.target.value)) * 60000 })} /></Field>
          <Field label="Illegal-move corrections" hint="Retries after an illegal or unreadable answer."><Input type="number" min={0} max={10} value={s.invalidMoveRetryLimit} onChange={(e) => set({ invalidMoveRetryLimit: Number(e.target.value) })} /></Field>
          <Field label="Pause between moves (ms)"><Input type="number" min={0} max={10000} step={100} value={s.moveDelayMs} onChange={(e) => set({ moveDelayMs: Number(e.target.value) })} /></Field>
          <div className="md:col-span-4">
            <Field label="Starting FEN (optional)" hint="Leave empty for the standard starting position.">
              <Input className="num" placeholder="rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1" value={s.startingFen ?? ''} onChange={(e) => set({ startingFen: e.target.value || undefined })} />
            </Field>
            {fenError && <p className="mt-1 text-xs text-bad">{fenError}</p>}
          </div>
          <div className="md:col-span-2"><Toggle checked={s.autoContinue} onChange={(v) => set({ autoContinue: v })} label="Automatic continuation" hint="Off = wait for “Next move” after each AI move." /></div>
          <div className="md:col-span-2"><Toggle checked={s.autoClaimDraws} onChange={(v) => set({ autoClaimDraws: v })} label="Auto-claim draws" hint="End on threefold repetition and the 50-move rule. (75-move rule always applies.)" /></div>
        </div>
      </Card>

      <div className="flex items-center justify-between gap-6 rounded-lg border border-line bg-panel p-4">
        <div className="min-w-0 text-xs">
          {blockers.length === 0 ? <span className="text-good">Both players are verified and ready.</span> : <ul className="space-y-0.5 text-muted">{blockers.map((b) => <li key={b}>• {b}</li>)}</ul>}
        </div>
        <div className="flex shrink-0 gap-2">
          {live && <Button onClick={() => setView('arena')}>Go to running match</Button>}
          <Button disabled={blockers.length > 0 || setup.white.kind !== 'agent' || setup.black.kind !== 'agent'} title="Colours alternate each game; the series ends as soon as one side cannot be caught" onClick={() => void startSeries(3)}>Best of 3</Button>
          <Button disabled={blockers.length > 0 || setup.white.kind !== 'agent' || setup.black.kind !== 'agent'} onClick={() => void startSeries(5)}>Best of 5</Button>
          <Button variant="primary" size="md" disabled={blockers.length > 0} onClick={() => void startMatch()}>Start match</Button>
        </div>
      </div>
    </div>
  );
}
