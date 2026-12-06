/** Host / Origin validation. Together with the pairing token this blocks DNS rebinding and cross-site access. */
export function allowedHosts(port: number): Set<string> {
  return new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
}

export function allowedOrigins(port: number, extra: string[] = []): Set<string> {
  return new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`, ...extra]);
}

export function isHostAllowed(host: string | undefined, port: number): boolean {
  return !!host && allowedHosts(port).has(host.toLowerCase());
}

export function isOriginAllowed(origin: string | undefined, port: number, extra: string[] = []): boolean {
  return !!origin && allowedOrigins(port, extra).has(origin);
}
