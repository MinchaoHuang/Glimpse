export type PhotoRoute = {url: string; method: 'auto' | 'ble'};

/**
 * Where a requested photo should be delivered, chosen per photo like PocketCaptureService.host() on Android.
 *
 * The phone's receiver listens on every interface, but the iOS SDK builds its URL from whatever address the phone
 * had when the receiver started, and its Bluetooth relay also posts photos to that URL. Once the phone leaves that
 * Wi-Fi, every upload would fail. So each request uses the phone's current Wi-Fi address, and loopback when
 * Bluetooth is forced or the phone has no Wi-Fi: the relay then runs on the phone itself.
 *
 * wifiHost: the phone's Wi-Fi or hotspot address, null when it has none, undefined when this platform cannot
 * tell (the receiver URL is then used as is).
 */
export function photoRoute(receiverUrl: string, transfer: 'auto' | 'ble', wifiHost: string | null | undefined): PhotoRoute {
  if (wifiHost === undefined) return {url: receiverUrl, method: transfer};
  const ble = transfer === 'ble' || !wifiHost;
  const host = ble ? '127.0.0.1' : wifiHost;
  return {url: receiverUrl.replace(/^(\w+:\/\/)[^/:]+/, `$1${host}`), method: ble ? 'ble' : transfer};
}
