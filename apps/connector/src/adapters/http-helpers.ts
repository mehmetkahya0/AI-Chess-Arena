import { AgentError } from '@arena/agent-protocol';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/** Local runtimes must be on loopback: the connector never talks to remote model servers. */
export function assertLoopbackUrl(url: string): string {
  const u = new URL(url);
  if (!LOOPBACK.has(u.hostname)) throw new Error(`Refusing non-loopback runtime URL: ${u.hostname}`);
  return u.origin;
}

export async function fetchJson<T>(url: string, init: RequestInit & { timeoutMs: number; signal?: AbortSignal; maxBytes?: number }): Promise<T> {
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort();
  }, init.timeoutMs);
  const signal = init.signal ? AbortSignal.any([init.signal, ctl.signal]) : ctl.signal;
  const max = init.maxBytes ?? 1024 * 1024;
  try {
    const res = await fetch(url, { ...init, signal });
    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > max) {
          await reader.cancel();
          throw new AgentError('output-too-large', 'Runtime response exceeded the size limit.');
        }
        chunks.push(value);
      }
    }
    const text = Buffer.concat(chunks).toString('utf8');
    if (!res.ok) throw new AgentError(res.status === 401 || res.status === 403 ? 'auth' : 'process', `HTTP ${res.status}: ${text.slice(0, 200)}`);
    return JSON.parse(text) as T;
  } catch (e) {
    if (e instanceof AgentError) throw e;
    if (timedOut) throw new AgentError('timeout', `No response within ${Math.round(init.timeoutMs / 1000)}s.`);
    if (init.signal?.aborted) throw new AgentError('cancelled', 'Request cancelled.');
    throw new AgentError('unavailable', `Runtime unreachable: ${(e as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}
