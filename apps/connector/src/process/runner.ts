/**
 * Safe child-process execution. Callers can only run an executable that was resolved from an
 * allowlisted name (or injected by tests), with argv built by the adapter. User-supplied text never
 * becomes part of a shell command line: prompts travel over stdin.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';

export interface Launcher {
  command: string;
  /** Arguments placed before the adapter's own arguments (used by tests: ['fake-cli.mjs']). */
  prefixArgs?: string[];
}

const ALLOWED_NAMES = new Set(['claude', 'opencode', 'ollama', 'lms']);

/** Resolve an allowlisted tool name to an absolute path using PATH (no shell involved). */
export function resolveExecutable(name: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (!ALLOWED_NAMES.has(name)) throw new Error(`Executable "${name}" is not allowlisted`);
  const dirs = (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean);
  const isWin = process.platform === 'win32';
  const exts = isWin ? ['.exe', '.com', '.cmd', '.bat'] : [''];
  const home = env.HOME ?? env.USERPROFILE;
  if (home) dirs.push(join(home, '.local', 'bin'), join(home, '.claude', 'local'));
  for (const dir of dirs) {
    for (const ext of exts) {
      const p = join(dir, name + ext);
      try {
        if (existsSync(p) && statSync(p).isFile()) return p;
      } catch {
        /* ignore */
      }
    }
  }
  return null;
}

export const isCmdShim = (command: string) => process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);

const SAFE_CMD_ARG = /^[A-Za-z0-9._:\-/@#=, ]*$/;

export interface RunOptions {
  launcher: Launcher;
  args: string[];
  stdin?: string;
  cwd?: string;
  timeoutMs: number;
  maxOutputBytes?: number;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
}

export interface RunResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  timedOut: boolean;
  aborted: boolean;
  truncated: boolean;
}

/** Environment for child processes: inherit, but drop credentials that would switch auth mode to API billing. */
export function scrubbedEnv(drop: string[] = [], extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of drop) delete env[k];
  return { ...env, ...extra };
}

export function killTree(child: ChildProcess) {
  const pid = child.pid;
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      const k = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      k.on('error', () => child.kill('SIGKILL'));
    } else {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }
  } catch {
    /* already gone */
  }
}

export function runProcess(opts: RunOptions): Promise<RunResult> {
  const { launcher, args, stdin, cwd, timeoutMs, signal } = opts;
  const maxBytes = opts.maxOutputBytes ?? 512 * 1024;
  const started = Date.now();

  let command = launcher.command;
  let argv = [...(launcher.prefixArgs ?? []), ...args];
  let verbatim = false;
  if (isCmdShim(command)) {
    for (const a of argv) if (!SAFE_CMD_ARG.test(a)) throw new Error('Unsafe argument for a .cmd launcher');
    argv = ['/d', '/s', '/c', `"${[command, ...argv].map((a) => (a.includes(' ') ? `"${a}"` : a)).join(' ')}"`];
    command = process.env.ComSpec ?? 'cmd.exe';
    verbatim = true;
  }

  return new Promise<RunResult>((resolve, reject) => {
    if (signal?.aborted) {
      resolve({ stdout: '', stderr: '', exitCode: null, durationMs: 0, timedOut: false, aborted: true, truncated: false });
      return;
    }
    const child = spawn(command, argv, {
      cwd,
      env: opts.env ?? process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      windowsVerbatimArguments: verbatim,
      detached: process.platform !== 'win32',
      shell: false,
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let outBytes = 0;
    let errBytes = 0;
    let truncated = false;
    let timedOut = false;
    let aborted = false;
    let settled = false;

    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve({
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8').slice(-4000),
        exitCode,
        durationMs: Date.now() - started,
        timedOut,
        aborted,
        truncated,
      });
    };
    const onAbort = () => {
      aborted = true;
      killTree(child);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout!.on('data', (d: Buffer) => {
      outBytes += d.length;
      if (outBytes > maxBytes) {
        truncated = true;
        killTree(child);
        return;
      }
      out.push(d);
    });
    child.stderr!.on('data', (d: Buffer) => {
      errBytes += d.length;
      if (errBytes <= 64 * 1024) err.push(d);
    });
    child.on('error', (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(e);
    });
    child.on('close', (code) => finish(code));
    child.stdin!.on('error', () => {});
    child.stdin!.end(stdin ?? '');
  });
}
