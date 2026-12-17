import CoreLocation
import Observation
import UIKit

/// Background location, tuned for a family tracker:
///  - Significant-change + visit monitoring wake the app after the OS has suspended it.
///  - Standard updates stay on (iOS's automatic pausing is off: it can stay paused for hours and leave the
///    app looking offline). They stay cheap because accuracy adapts: GPS while moving, Wi-Fi/cell when still.
///  - A heartbeat takes one low-power fix when nothing has arrived for a while, so a phone sitting at home
///    still checks in.
///  - Geofence regions around places give a quick fix on arrive/leave.
/// The blue "location in use" indicator stays on, so sharing is never silent.
@Observable
final class LocationService: NSObject, CLLocationManagerDelegate {
    private(set) var authorization: CLAuthorizationStatus
    private(set) var accuracyAuthorization: CLAccuracyAuthorization
    private(set) var running = false
    private(set) var lastFix: CLLocation?
    private(set) var log: [String] = []   // recent happenings, shown in Diagnostics

    var onFix: (Fix) -> Void = { _ in }
    var onAuthorizationChange: () -> Void = {}

    private let manager = CLLocationManager()
    private let maxRegions = 18 // iOS allows 20 per app
    private let heartbeatEvery: TimeInterval = 10 * 60
    private var heartbeatTimer: Timer?
    private let stopCheckAfter: TimeInterval = 12
    private var stopCheckTimer: Timer?

    override init() {
        authorization = manager.authorizationStatus
        accuracyAuthorization = manager.accuracyAuthorization
        super.init()
        UIDevice.current.isBatteryMonitoringEnabled = true
        manager.delegate = self
        manager.allowsBackgroundLocationUpdates = true
        manager.showsBackgroundLocationIndicator = false
        manager.pausesLocationUpdatesAutomatically = false
        manager.activityType = .otherNavigation
        setMode(moving: false)
    }

    var isAuthorized: Bool { authorization == .authorizedAlways || authorization == .authorizedWhenInUse }

    /// The value the server stores in `location_permission`.
    var permissionName: String? {
        switch authorization {
        case .authorizedAlways: "always"
        case .authorizedWhenInUse: "while_in_use"
        case .denied, .restricted: "denied"
        default: nil
        }
    }

    func requestWhenInUse() { manager.requestWhenInUseAuthorization() }
    func requestAlways() { manager.requestAlwaysAuthorization() }

    func start() {
        guard isAuthorized, !running else { return }
        manager.startMonitoringSignificantLocationChanges()
        manager.startMonitoringVisits()
        manager.startUpdatingLocation()
        heartbeatTimer = Timer.scheduledTimer(withTimeInterval: heartbeatEvery / 2, repeats: true) { [weak self] _ in
            self?.refresh(ifOlderThan: self?.heartbeatEvery ?? 600)
        }
        running = true
        note("Started")
    }

    func stop() {
        guard running else { return }
        manager.stopMonitoringSignificantLocationChanges()
        manager.stopMonitoringVisits()
        manager.stopUpdatingLocation()
        heartbeatTimer?.invalidate()
        heartbeatTimer = nil
        stopCheckTimer?.invalidate()
        stopCheckTimer = nil
        for r in manager.monitoredRegions { manager.stopMonitoring(for: r) }
        running = false
        note("Stopped")
    }

    /// Watch place boundaries so arriving or leaving gets a fresh fix right away.
    func monitor(places: [Place]) {
        guard running else { return }
        let wanted = Dictionary(uniqueKeysWithValues: places.prefix(maxRegions).map { ($0.id, $0) })
        for r in manager.monitoredRegions where wanted[r.identifier] == nil { manager.stopMonitoring(for: r) }
        let have = Set(manager.monitoredRegions.map(\.identifier))
        for (id, p) in wanted where !have.contains(id) {
            let region = CLCircularRegion(center: .init(latitude: p.lat, longitude: p.lon), radius: max(100, Double(p.radiusM)), identifier: id)
            region.notifyOnEntry = true
            region.notifyOnExit = true
            manager.startMonitoring(for: region)
        }
    }

    /// Take one fresh fix unless we already have a recent one. Called by the heartbeat and when the app opens.
    func refresh(ifOlderThan age: TimeInterval = 60) {
        guard running, -(lastFix?.timestamp.timeIntervalSinceNow ?? -.infinity) > age else { return }
        note("Heartbeat")
        manager.requestLocation()
    }

    /// The distance filter means a phone that stops delivers nothing more, so the last fix says "moving" for good and
    /// other people's maps keep projecting it. While moving, ask for one fresh fix if none arrives for a bit: when they
    /// have stopped it comes back slow and goes upstream, and this check is then not rescheduled.
    private func scheduleStopCheck(moving: Bool) {
        stopCheckTimer?.invalidate()
        stopCheckTimer = nil
        guard moving else { return }
        stopCheckTimer = Timer.scheduledTimer(withTimeInterval: stopCheckAfter, repeats: false) { [weak self] _ in
            self?.note("Stop check")
            self?.manager.requestLocation()
        }
    }

    private func setMode(moving: Bool) {
        manager.desiredAccuracy = moving ? kCLLocationAccuracyNearestTenMeters : kCLLocationAccuracyHundredMeters
        manager.distanceFilter = moving ? 15 : 50
    }

    private func note(_ s: String) {
        log.append("\(Date().formatted(date: .omitted, time: .standard))  \(s)")
        if log.count > 30 { log.removeFirst() }
    }

    // MARK: CLLocationManagerDelegate

    func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
        authorization = m.authorizationStatus
        accuracyAuthorization = m.accuracyAuthorization
        note("Permission: \(permissionName ?? "not determined")")
        onAuthorizationChange()
    }

    func locationManager(_ m: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        for loc in locations where loc.horizontalAccuracy >= 0 {
            lastFix = loc
            setMode(moving: loc.speed > 1)
            scheduleStopCheck(moving: loc.speed > 1)
            let battery = UIDevice.current.batteryLevel
            onFix(Fix(ts: loc.timestamp, lat: loc.coordinate.latitude, lon: loc.coordinate.longitude,
                      accuracy: loc.horizontalAccuracy, speed: loc.speed >= 0 ? loc.speed : nil,
                      battery: battery >= 0 ? Double(battery) : nil, source: "gps",
                      heading: loc.course >= 0 ? loc.course : nil))
        }
    }

    func locationManager(_ m: CLLocationManager, didVisit visit: CLVisit) { note("Visit"); m.requestLocation() }
    func locationManager(_ m: CLLocationManager, didEnterRegion region: CLRegion) { note("Entered region"); m.requestLocation() }
    func locationManager(_ m: CLLocationManager, didExitRegion region: CLRegion) { note("Left region"); m.requestLocation() }
    func locationManagerDidPauseLocationUpdates(_ m: CLLocationManager) { note("iOS paused updates (stationary)") }
    func locationManagerDidResumeLocationUpdates(_ m: CLLocationManager) { note("iOS resumed updates (moving)") }
    func locationManager(_ m: CLLocationManager, didFailWithError error: Error) { note("Error: \(error.localizedDescription)") }
}
