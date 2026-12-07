import CoreLocation
import Darwin
import ExpoModulesCore
import UIKit

/// iOS pocket mode support. iOS suspends a backgrounded app within seconds; continuous location updates started
/// in the foreground (While Using permission is enough) keep it running with the screen locked, so the JS capture
/// loop, the Bluetooth link and the local photo receiver keep working. The location itself is never used, so the
/// coarsest accuracy is requested.
public class PocketKeepAliveModule: Module {
  private var keeper: LocationKeeper?
  private let logQueue = DispatchQueue(label: "pocket-keep-alive.run-log")

  public func definition() -> ModuleDefinition {
    Name("PocketKeepAlive")
    Events("onKeepAliveLost")

    AsyncFunction("start") { () throws in
      try self.locationKeeper().start()
    }.runOnQueue(.main)

    AsyncFunction("stop") {
      self.keeper?.stop()
    }.runOnQueue(.main)

    /// Phone battery and thermal state, in the same fields as the Android run log.
    AsyncFunction("phoneStatus") { () -> [String: Any] in
      let device = UIDevice.current
      device.isBatteryMonitoringEnabled = true
      var status: [String: Any] = [
        "phoneCharging": device.batteryState == .charging || device.batteryState == .full,
        "phoneThermal": androidThermalStatus(ProcessInfo.processInfo.thermalState),
      ]
      if device.batteryLevel >= 0 { status["phoneBattery"] = Int((device.batteryLevel * 100).rounded()) }
      return status
    }.runOnQueue(.main)

    /// The phone's own Wi-Fi (en0) or Personal Hotspot (bridge*) IPv4 address, or nil when it has neither.
    Function("wifiAddress") { () -> String? in
      localWifiAddress()
    }

    /// Appends one line to Documents/pocket-runs/<name>.
    AsyncFunction("appendRunLog") { (name: String, line: String) throws in
      guard name.range(of: #"^[A-Za-z0-9._-]+\.jsonl$"#, options: .regularExpression) != nil else {
        throw KeepAliveException("Invalid run log name")
      }
      let directory = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("pocket-runs", isDirectory: true)
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      let file = directory.appendingPathComponent(name)
      if !FileManager.default.fileExists(atPath: file.path) {
        FileManager.default.createFile(atPath: file.path, contents: nil)
      }
      let handle = try FileHandle(forWritingTo: file)
      defer { try? handle.close() }
      try handle.seekToEnd()
      try handle.write(contentsOf: Data((line + "\n").utf8))
    }.runOnQueue(logQueue)

    OnDestroy {
      DispatchQueue.main.async { self.keeper?.stop() }
    }
  }

  private func locationKeeper() -> LocationKeeper {
    if let keeper { return keeper }
    let keeper = LocationKeeper { [weak self] reason in
      self?.sendEvent("onKeepAliveLost", ["reason": reason])
    }
    self.keeper = keeper
    return keeper
  }
}

private final class LocationKeeper: NSObject, CLLocationManagerDelegate {
  private let manager = CLLocationManager()
  private let onLost: (String) -> Void
  private var running = false

  init(onLost: @escaping (String) -> Void) {
    self.onLost = onLost
    super.init()
    manager.delegate = self
  }

  func start() throws {
    let modes = Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String] ?? []
    // Setting allowsBackgroundLocationUpdates without this mode crashes the app.
    guard modes.contains("location") else {
      throw KeepAliveException("This build cannot run in the background. Install the updated iOS build.")
    }
    guard isAuthorized(manager.authorizationStatus) else {
      throw KeepAliveException("Allow location access (While Using the App) so pocket mode keeps running while the phone is locked.")
    }
    manager.desiredAccuracy = kCLLocationAccuracyThreeKilometers
    manager.distanceFilter = kCLDistanceFilterNone
    manager.pausesLocationUpdatesAutomatically = false
    manager.allowsBackgroundLocationUpdates = true
    manager.showsBackgroundLocationIndicator = true
    manager.startUpdatingLocation()
    running = true
  }

  func stop() {
    guard running else { return }
    running = false
    manager.stopUpdatingLocation()
    manager.allowsBackgroundLocationUpdates = false
  }

  func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {}

  func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
    // kCLErrorLocationUnknown is transient and updates continue; a denial ends background execution.
    guard running, (error as? CLError)?.code == .denied else { return }
    stop()
    onLost("Location access was turned off")
  }

  func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    guard running, !isAuthorized(manager.authorizationStatus) else { return }
    stop()
    onLost("Location access was turned off")
  }

  private func isAuthorized(_ status: CLAuthorizationStatus) -> Bool {
    status == .authorizedWhenInUse || status == .authorizedAlways
  }
}

/// Maps to Android's PowerManager thermal scale (0 none, 1 light, 3 severe, 4 critical) so one summary reads both.
private func androidThermalStatus(_ state: ProcessInfo.ThermalState) -> Int {
  switch state {
  case .nominal: return 0
  case .fair: return 1
  case .serious: return 3
  case .critical: return 4
  @unknown default: return 0
  }
}

private func localWifiAddress() -> String? {
  var interfaces: UnsafeMutablePointer<ifaddrs>?
  guard getifaddrs(&interfaces) == 0, let first = interfaces else { return nil }
  defer { freeifaddrs(interfaces) }
  var cursor: UnsafeMutablePointer<ifaddrs>? = first
  while let current = cursor {
    defer { cursor = current.pointee.ifa_next }
    let interface = current.pointee
    let name = String(cString: interface.ifa_name)
    guard name == "en0" || name.hasPrefix("bridge"),
          (interface.ifa_flags & UInt32(IFF_UP)) != 0,
          let address = interface.ifa_addr, address.pointee.sa_family == UInt8(AF_INET) else { continue }
    var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
    guard getnameinfo(address, socklen_t(address.pointee.sa_len), &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST) == 0 else { continue }
    let ip = String(cString: host)
    if !ip.hasPrefix("169.254.") { return ip }
  }
  return nil
}

private final class KeepAliveException: GenericException<String>, @unchecked Sendable {
  override var reason: String { param }
}
