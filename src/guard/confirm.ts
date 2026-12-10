import * as crypto from 'node:crypto';
import type { ConfirmationChallenge } from '../types.js';

interface StoredChallenge {
  hash: string;
  expiresAtMs: number;
  challenge: ConfirmationChallenge;
}

const CHALLENGE_TTL_MS = 5 * 60_000;

/**
 * One-time SHA-256 bound confirmation guard (matching agy-dbtool / agy-sshtool).
 * Ensures AI agents never silently install, update, uninstall, or restore plugins without user approval.
 */
export class ConfirmationGuard {
  private readonly pending = new Map<string, StoredChallenge>();

  private hashAction(action: string, target: string, payloadKey: string): string {
    return crypto.createHash('sha256').update(`${action}\n${target}\n${payloadKey}`).digest('hex');
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [id, rec] of this.pending.entries()) {
      if (rec.expiresAtMs <= now) this.pending.delete(id);
    }
  }

  issue(action: string, target: string, payloadKey: string, summary: string, risks: string[]): ConfirmationChallenge {
    this.pruneExpired();
    const challengeId = `mkt_${crypto.randomBytes(8).toString('hex')}`;
    const expiresAtMs = Date.now() + CHALLENGE_TTL_MS;
    const challenge: ConfirmationChallenge = {
      challengeId,
      action,
      target,
      summary,
      risks,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
    this.pending.set(challengeId, {
      hash: this.hashAction(action, target, payloadKey),
      expiresAtMs,
      challenge,
    });
    return challenge;
  }

  consume(challengeId: string | undefined, action: string, target: string, payloadKey: string): boolean {
    this.pruneExpired();
    if (!challengeId) return false;
    const rec = this.pending.get(challengeId);
    if (!rec) return false;
    if (rec.expiresAtMs <= Date.now()) {
      this.pending.delete(challengeId);
      return false;
    }
    const expected = this.hashAction(action, target, payloadKey);
    if (rec.hash !== expected) return false;
    this.pending.delete(challengeId);
    return true;
  }
}
