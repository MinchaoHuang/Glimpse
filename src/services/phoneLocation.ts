import * as Location from 'expo-location';
import {locationAt, type FrameLocation, type LocationFix} from '../core/location';
import {withDeadline} from '../core/deadline';

export class PhoneLocation {
  private subscription: Location.LocationSubscription | null = null;
  private fix: LocationFix | null = null;
  private generation = 0;
  private state: FrameLocation = {status: 'disabled'};

  async start(enabled: boolean) {
    this.stop();
    const generation = this.generation;
    this.state = {status: enabled ? 'unavailable' : 'disabled'};
    if (!enabled) return;
    let permission: Location.LocationPermissionResponse;
    try { permission = await withDeadline(Location.getForegroundPermissionsAsync(), 3000, 'Location permission check timed out'); }
    catch { return; }
    if (generation !== this.generation) return;
    if (!permission.granted) { this.state = {status: 'permission-denied'}; return; }
    const pending = Location.watchPositionAsync(
      {accuracy: Location.Accuracy.Balanced, timeInterval: 5000, distanceInterval: 5},
      (value) => {
        if (generation !== this.generation) return;
        this.fix = value.coords.accuracy === null ? null : {
          latitude: value.coords.latitude, longitude: value.coords.longitude,
          accuracyM: value.coords.accuracy, timestamp: value.timestamp,
        };
      },
      () => { if (generation === this.generation) { this.fix = null; this.state = {status: 'unavailable'}; } },
    ).then((subscription) => {
      if (generation !== this.generation) subscription.remove();
      else this.subscription = subscription;
      return subscription;
    });
    try { await withDeadline(pending, 10_000, 'Location startup timed out'); }
    catch { if (generation === this.generation) { this.stop(); this.state = {status: 'unavailable'}; } }
  }

  snapshot(requestedAt: number): FrameLocation {
    return this.fix ? locationAt(this.fix, requestedAt) : this.state;
  }

  stop() {
    this.generation++;
    this.subscription?.remove();
    this.subscription = null;
    this.fix = null;
    this.state = {status: 'disabled'};
  }
}
