import {POCKET_IDLE_LIMIT_MS, POCKET_RUN_LIMIT_MS} from './captureConfig';

export type PocketPhase = 'off' | 'preparing' | 'binding' | 'armed' | 'capturing' | 'stopping' | 'faulted';

/** TypeScript twin of PocketPolicy.java for iOS pocket mode: the same button rules and limits. */
export class PocketPolicy {
  phase: PocketPhase = 'off';
  button = '';
  private lastPress = -2000;
  private lastTimestamp = Number.NEGATIVE_INFINITY;

  /**
   * Applies one glasses button press. The first short press while binding only records the button;
   * later short presses of that button start or stop capture, and return true when they do.
   */
  press(id: string | null | undefined, kind: string, timestamp: number, now: number): boolean {
    if (kind !== 'short' || !id || !id.trim() || id === 'unknown') return false;
    if (now - this.lastPress < 1200 || (timestamp > 0 && timestamp === this.lastTimestamp)) return false;
    if (this.phase !== 'binding' && id !== this.button) return false;
    this.lastPress = now;
    this.lastTimestamp = timestamp;
    if (this.phase === 'binding') { this.button = id; this.phase = 'armed'; return false; }
    if (this.phase === 'armed') { this.phase = 'capturing'; return true; }
    if (this.phase === 'capturing') { this.phase = 'stopping'; return true; }
    return false;
  }
}

export function runLimitReached(began: number, now: number) {
  return now - began >= POCKET_RUN_LIMIT_MS;
}

export function idleExpired(phase: PocketPhase, idleSince: number, now: number) {
  return (phase === 'binding' || phase === 'armed') && now - idleSince > POCKET_IDLE_LIMIT_MS;
}
