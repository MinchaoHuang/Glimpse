/**
 * Summarizes a pocket-capture endurance log written by PocketRunLog.kt (one JSON object per line:
 * "start", one "photo" per received photo, "end"). Answers how long a run lasted, why it ended,
 * how regular capture was, and how fast the phone and glasses batteries drained.
 */

type RunEvent = {
  event?: string; t?: number;
  phoneBattery?: number; phoneCharging?: boolean; phoneTempC?: number; phoneThermal?: number;
  glassesBattery?: number; glassesCharging?: boolean;
  requestedAt?: number; receivedAt?: number; bytes?: number;
  transfer?: string; intervalMs?: number; reason?: string;
  /** iOS only: React Native app state when the line was written. */
  appState?: string;
};
export type Spread = {median: number; p90: number; max: number};
export type Drain = {start: number; end: number; perHour: number | null; charging: boolean};
export type PocketRunSummary = {
  startedAt: number; endedAt: number; durationMs: number;
  /** The run's own end reason, or a note that the log stops without one (app killed, phone off). */
  endReason: string;
  photos: number; transfer: string | null; targetIntervalMs: number;
  intervalMs: Spread | null; transferMs: Spread | null;
  /** Gaps between consecutive photos longer than twice the target interval. */
  longGaps: number;
  phoneBattery: Drain | null; glassesBattery: Drain | null;
  phoneTempC: {start: number; max: number} | null; phoneThermalMax: number | null;
  /** Lines that were not valid JSON, e.g. the last line of a log cut off mid-write. */
  skippedLines: number;
  /** iOS logs: photos received while the app was in the background (phone locked or another app open). */
  backgroundPhotos: number | null;
  /** iOS logs: failed photos the run skipped before trying again. */
  skippedErrors: number;
};

const NO_END = 'no end record: the app or phone stopped before the run could finish';

export function summarizePocketRun(text: string): PocketRunSummary {
  const events: RunEvent[] = [];
  let skippedLines = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const value: unknown = JSON.parse(line);
      if (value && typeof value === 'object' && typeof (value as RunEvent).t === 'number') events.push(value as RunEvent);
      else skippedLines++;
    } catch { skippedLines++; }
  }
  if (!events.length) throw new Error('No log entries found');
  const start = events.find((row) => row.event === 'start') ?? events[0]!;
  const end = events.find((row) => row.event === 'end');
  const last = end ?? events.at(-1)!;
  const photos = events.filter((row) => row.event === 'photo' && typeof row.requestedAt === 'number');
  const targetIntervalMs = start.intervalMs ?? 30_000;
  const requested = photos.map((row) => row.requestedAt!);
  const gaps = requested.slice(1).map((time, i) => time - requested[i]!);
  const transfers = photos.filter((row) => typeof row.receivedAt === 'number').map((row) => row.receivedAt! - row.requestedAt!);
  const durationMs = last.t! - start.t!;
  const temps = events.map((row) => row.phoneTempC).filter((value): value is number => typeof value === 'number');
  const thermals = events.map((row) => row.phoneThermal).filter((value): value is number => typeof value === 'number');
  return {
    startedAt: start.t!, endedAt: last.t!, durationMs,
    endReason: end?.reason ?? NO_END,
    photos: photos.length, transfer: start.transfer ?? null, targetIntervalMs,
    intervalMs: spread(gaps), transferMs: spread(transfers),
    longGaps: gaps.filter((gap) => gap > 2 * targetIntervalMs).length,
    phoneBattery: drain(events, 'phoneBattery', 'phoneCharging', durationMs),
    glassesBattery: drain(events, 'glassesBattery', 'glassesCharging', durationMs),
    phoneTempC: temps.length ? {start: temps[0]!, max: Math.max(...temps)} : null,
    phoneThermalMax: thermals.length ? Math.max(...thermals) : null,
    skippedLines,
    skippedErrors: events.filter((row) => row.event === 'error').length,
    backgroundPhotos: photos.some((row) => typeof row.appState === 'string') ? photos.filter((row) => row.appState === 'background').length : null,
  };
}

function spread(values: number[]): Spread | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (q: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))]!;
  return {median: rank(0.5), p90: rank(0.9), max: sorted.at(-1)!};
}

function drain(events: RunEvent[], level: 'phoneBattery' | 'glassesBattery', charging: 'phoneCharging' | 'glassesCharging', durationMs: number): Drain | null {
  const readings = events.filter((row) => typeof row[level] === 'number');
  if (!readings.length) return null;
  const start = readings[0]![level]!;
  const end = readings.at(-1)![level]!;
  const hours = durationMs / 3_600_000;
  return {start, end, perHour: hours > 0 ? (start - end) / hours : null, charging: events.some((row) => row[charging] === true)};
}

const THERMAL = ['none', 'light', 'moderate', 'severe', 'critical', 'emergency', 'shutdown'];

export function formatPocketRunSummary(summary: PocketRunSummary): string {
  const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  const spreadText = (value: Spread) => `median ${seconds(value.median)}, p90 ${seconds(value.p90)}, max ${seconds(value.max)}`;
  const drainText = (value: Drain) => `${value.start}% → ${value.end}%` +
    (value.charging ? ' (charging during the run, so this is not a drain rate)' : value.perHour === null ? '' : ` (${value.perHour.toFixed(1)}%/h)`);
  const time = (ms: number) => new Date(ms).toLocaleString('sv-SE');
  const lines = [
    `Run: ${time(summary.startedAt)} → ${time(summary.endedAt)} (${hoursMinutes(summary.durationMs)})`,
    `Ended: ${summary.endReason}`,
    `Photos: ${summary.photos} (target every ${seconds(summary.targetIntervalMs)}, transfer ${summary.transfer ?? 'unknown'})`,
    `Interval between photos: ${summary.intervalMs ? spreadText(summary.intervalMs) : 'n/a'}; ${summary.longGaps} gap(s) over ${seconds(2 * summary.targetIntervalMs)}`,
    `Transfer time: ${summary.transferMs ? spreadText(summary.transferMs) : 'n/a'}`,
    `Phone battery: ${summary.phoneBattery ? drainText(summary.phoneBattery) : 'n/a'}`,
    `Glasses battery: ${summary.glassesBattery ? drainText(summary.glassesBattery) : 'n/a'}`,
    `Phone temperature: ${summary.phoneTempC ? `${summary.phoneTempC.start.toFixed(1)} °C at start, max ${summary.phoneTempC.max.toFixed(1)} °C` : 'n/a'}` +
      (summary.phoneThermalMax === null ? '' : `; worst thermal status ${THERMAL[summary.phoneThermalMax] ?? summary.phoneThermalMax}`),
  ];
  if (summary.backgroundPhotos !== null) lines.splice(3, 0, `Photos received in the background (phone locked or app switched away): ${summary.backgroundPhotos} of ${summary.photos}`);
  if (summary.skippedErrors) lines.splice(3, 0, `Failed photos skipped (run continued): ${summary.skippedErrors}`);
  if (summary.skippedLines) lines.push(`Skipped ${summary.skippedLines} unreadable line(s)`);
  return lines.join('\n');
}

function hoursMinutes(ms: number) {
  const minutes = Math.round(ms / 60_000);
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
}
