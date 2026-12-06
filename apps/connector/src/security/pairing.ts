import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 symbols, no ambiguous characters
const sha = (s: string) => createHash('sha256').update(s).digest();

export function generateCode(): string {
  const bytes = randomBytes(16); // 16 symbols x 5 bits = 80 bits of entropy
  let out = '';
  for (let i = 0; i < 16; i++) out += ALPHABET[bytes[i] & 31];
  return out.match(/.{4}/g)!.join('-');
}

export const normalizeCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** One-time pairing code -> session token. Tokens live in memory only: a connector restart un-pairs every browser. */
export class PairingManager {
  private code = '';
  private expiresAt = 0;
  private failures = 0;
  private tokens = new Set<string>(); // sha256 hex of issued tokens
  constructor(private ttlMs = 10 * 60 * 1000, private maxFailures = 5, private now = () => Date.now()) {
    this.newCode();
  }

  newCode(): string {
    this.code = generateCode();
    this.expiresAt = this.now() + this.ttlMs;
    this.failures = 0;
    return this.code;
  }
  currentCode() { return this.code; }
  isCodeActive() { return !!this.code && this.now() < this.expiresAt && this.failures < this.maxFailures; }

  /** Returns a new session token, or null. Failed attempts burn the code after maxFailures. */
  pair(attempt: string): string | null {
    if (!this.isCodeActive()) return null;
    const a = sha(normalizeCode(attempt));
    const b = sha(normalizeCode(this.code));
    if (!timingSafeEqual(a, b)) {
      if (++this.failures >= this.maxFailures) this.code = '';
      return null;
    }
    this.code = ''; // single use
    const token = randomBytes(32).toString('base64url');
    this.tokens.add(sha(token).toString('hex'));
    return token;
  }

  validate(token: string): boolean {
    if (typeof token !== 'string' || token.length > 256) return false;
    return this.tokens.has(sha(token).toString('hex'));
  }
}
