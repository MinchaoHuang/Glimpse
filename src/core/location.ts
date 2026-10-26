export type LocationFix = {latitude: number; longitude: number; accuracyM: number; timestamp: number};
export type FrameLocation =
  | {status: 'available'; fix: LocationFix; ageMs: number}
  | {status: 'disabled' | 'permission-denied' | 'unavailable' | 'stale' | 'inaccurate'};

export function validFix(value: unknown): value is LocationFix {
  if (!value || typeof value !== 'object') return false;
  const v = value as LocationFix;
  return Number.isFinite(v.latitude) && Math.abs(v.latitude) <= 90 &&
    Number.isFinite(v.longitude) && Math.abs(v.longitude) <= 180 &&
    Number.isFinite(v.accuracyM) && v.accuracyM >= 0 &&
    Number.isFinite(v.timestamp) && v.timestamp >= 0;
}

export function locationAt(fix: LocationFix | null, requestedAt: number): FrameLocation {
  if (!validFix(fix)) return {status: 'unavailable'};
  const ageMs = requestedAt - fix.timestamp;
  if (ageMs < -1000 || ageMs > 30_000) return {status: 'stale'};
  if (fix.accuracyM > 100) return {status: 'inaccurate'};
  return {status: 'available', fix: {...fix}, ageMs: Math.max(0, ageMs)};
}
