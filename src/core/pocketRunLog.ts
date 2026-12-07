/**
 * The pocket run log format written by PocketRunLog.kt on Android, produced here for iOS pocket mode so that
 * `npm run summarize:pocket-run` reads runs from both platforms.
 */
export type PhoneStatus = {phoneBattery?: number; phoneCharging?: boolean; phoneTempC?: number; phoneThermal?: number};
export type GlassesBattery = {level: number | null; charging: boolean};

/** Same name as PocketRunLog.kt: local start time, then the last 8 characters of the session id. */
export function runLogName(startedAt: number, session: string) {
  const d = new Date(startedAt);
  const two = (value: number) => String(value).padStart(2, '0');
  return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}-${session.slice(-8)}.jsonl`;
}

export function runLogLine(event: string, t: number, fields: Record<string, unknown>, phone: PhoneStatus | null, glasses: GlassesBattery | null) {
  const row: Record<string, unknown> = {...fields, event, t, ...phone};
  if (glasses) {
    if (glasses.level !== null) row.glassesBattery = glasses.level;
    row.glassesCharging = glasses.charging;
  }
  return JSON.stringify(row);
}

/** The end reasons PocketCaptureService.kt records, in the same order of precedence. */
export function runEndReason(run: {limitReached: boolean; fault: string | null; exiting: boolean}) {
  if (run.limitReached) return 'run limit';
  if (run.fault !== null) return `fault: ${run.fault}`;
  if (run.exiting) return 'pocket mode exited';
  return 'stopped by user';
}
