import { ChallengeStore } from 'agy-plugin-kit/guard';
import type { ConfirmationChallenge } from '../types.js';

const CHALLENGE_TTL_MS = 5 * 60_000;
const MAX_PENDING_CHALLENGES = 1024;

/**
 * One-time SHA-256 bound confirmation guard backed by `agy-plugin-kit/guard`
 * (bounded capacity, constant-time hash verification, automatic expiry sweep).
 * Ensures AI agents never silently install, update, uninstall, or restore plugins without user approval.
 */
export class ConfirmationGuard {
  private readonly store = new ChallengeStore<ConfirmationChallenge>({
    ttlMs: CHALLENGE_TTL_MS,
    maxEntries: MAX_PENDING_CHALLENGES,
    prefix: 'mkt_',
    idBytes: 12,
  });
  private readonly metaById = new Map<string, Record<string, unknown>>();

  issue(
    action: string,
    target: string,
    payloadKey: string,
    summary: string,
    risks: string[],
    meta?: Record<string, unknown>,
  ): ConfirmationChallenge {
    const scopeKey = `${action}\n${target}`;
    const stored = this.store.issue(payloadKey, scopeKey);
    const challenge: ConfirmationChallenge = {
      challengeId: stored.id,
      action,
      target,
      summary,
      risks,
      expiresAt: new Date(stored.expiresAt).toISOString(),
    };
    if (meta !== undefined) {
      while (this.metaById.size >= MAX_PENDING_CHALLENGES) {
        const oldest = this.metaById.keys().next().value;
        if (oldest === undefined) break;
        this.metaById.delete(oldest);
      }
      this.metaById.set(stored.id, meta);
    }
    return challenge;
  }

  consumeWithMeta<TMeta extends Record<string, unknown> = Record<string, unknown>>(
    challengeId: string | undefined,
    action: string,
    target: string,
    payloadKey: string,
  ): { ok: true; meta?: TMeta } | { ok: false } {
    if (!challengeId) return { ok: false };
    const meta = this.metaById.get(challengeId) as TMeta | undefined;
    this.metaById.delete(challengeId);
    const ok = this.store.consume(challengeId, payloadKey, `${action}\n${target}`);
    return ok ? { ok: true, meta } : { ok: false };
  }

  consume(challengeId: string | undefined, action: string, target: string, payloadKey: string): boolean {
    return this.consumeWithMeta(challengeId, action, target, payloadKey).ok;
  }

  dispose(): void {
    this.store.dispose();
    this.metaById.clear();
  }
}
