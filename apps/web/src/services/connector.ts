import { DEFAULT_CONNECTOR_PORT, type ClientMessage, type ConnectorInfo, type PairResponse, type ServerMessage } from '@arena/shared';

type Distribute<T> = T extends unknown ? Omit<T, 'id'> : never;
export type Request = Distribute<ClientMessage>;

export function defaultConnectorOrigin(): string {
  // Served by the connector itself => same origin. Dev server (5173) => default connector port.
  if (location.port && Number(location.port) !== 5173) return location.origin;
  return `http://127.0.0.1:${DEFAULT_CONNECTOR_PORT}`;
}

export async function fetchInfo(origin: string): Promise<ConnectorInfo & { pairingRequired: boolean }> {
  const r = await fetch(`${origin}/api/info`, { cache: 'no-store' });
  if (!r.ok) throw new Error(`Connector responded ${r.status}`);
  return r.json();
}

export async function pair(origin: string, code: string): Promise<PairResponse> {
  const r = await fetch(`${origin}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `Pairing failed (${r.status})`);
  return j as PairResponse;
}

export type ConnState = 'connecting' | 'connected' | 'disconnected' | 'unauthorized';

export interface ClientHandlers {
  onState(s: ConnState, reason?: string): void;
  onMessage(m: Exclude<ServerMessage, { type: 'response' }>): void;
}

/** WebSocket client: auth handshake, typed request/response, heartbeat and automatic reconnection. */
export class ConnectorClient {
  private ws: WebSocket | null = null;
  private pending = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void; timer: number }>();
  private seq = 0;
  private closedByUser = false;
  private retry = 0;
  private hb?: number;
  private reconnectTimer?: number;

  constructor(private origin: string, private token: string, private h: ClientHandlers) {}

  connect() {
    this.closedByUser = false;
    this.h.onState('connecting');
    const ws = new WebSocket(this.origin.replace(/^http/, 'ws') + '/ws');
    this.ws = ws;
    ws.onopen = async () => {
      try {
        await this.request({ type: 'auth', token: this.token } as Request, 8000);
        this.retry = 0;
        this.h.onState('connected');
        this.startHeartbeat();
      } catch {
        this.closedByUser = true;
        this.h.onState('unauthorized', 'Session rejected by the connector (it may have restarted).');
        ws.close();
      }
    };
    ws.onmessage = (ev) => {
      let m: ServerMessage;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.type === 'response') {
        const p = this.pending.get(m.id);
        if (!p) return;
        this.pending.delete(m.id); clearTimeout(p.timer);
        m.ok ? p.resolve(m.data) : p.reject(Object.assign(new Error(m.error), { code: m.code }));
      } else this.h.onMessage(m);
    };
    ws.onclose = () => {
      clearInterval(this.hb);
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('Connection lost')); }
      this.pending.clear();
      if (this.closedByUser) return;
      this.h.onState('disconnected');
      const delay = Math.min(10_000, 500 * 2 ** this.retry++);
      this.reconnectTimer = window.setTimeout(() => this.connect(), delay);
    };
    ws.onerror = () => {};
  }

  private startHeartbeat() {
    clearInterval(this.hb);
    this.hb = window.setInterval(() => {
      this.request({ type: 'agents.list' } as Request, 8000).catch(() => this.ws?.close());
    }, 15_000);
  }

  request<T = any>(req: Request, timeoutMs = 120_000): Promise<T> {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return reject(new Error('Not connected to the connector'));
      const id = `c${++this.seq}`;
      const timer = window.setTimeout(() => { this.pending.delete(id); reject(new Error('Connector did not respond in time')); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ ...req, id }));
    });
  }

  close() {
    this.closedByUser = true;
    clearInterval(this.hb); clearTimeout(this.reconnectTimer);
    this.ws?.close();
  }
}
