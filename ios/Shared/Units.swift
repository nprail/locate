import Foundation

/// The household's unit system. Positions, speeds and radii are metres and m/s everywhere; this only says how they
/// are shown: km, m and km/h, or mi, ft and mph. The server stores it and every client follows it.
enum Units: String, Codable, CaseIterable {
    case metric, imperial

    private func text(_ value: Double, _ unit: Dimension, digits: Int) -> String {
        Measurement(value: value, unit: unit).formatted(
            .measurement(width: .abbreviated, usage: .asProvided, numberFormatStyle: .number.precision(.fractionLength(digits))))
    }

    /// A trip or track length: "850 m" / "5.4 km", or "2,800 ft" / "3.4 mi".
    func distance(_ meters: Double) -> String {
        let m = Measurement(value: meters, unit: UnitLength.meters)
        switch self {
        case .metric: return meters < 1000 ? text(meters, UnitLength.meters, digits: 0) : text(m.converted(to: .kilometers).value, UnitLength.kilometers, digits: 1)
        case .imperial: return meters < 322 ? text(m.converted(to: .feet).value, UnitLength.feet, digits: 0) : text(m.converted(to: .miles).value, UnitLength.miles, digits: 1)
        }
    }

    /// A short length such as a place radius or GPS accuracy: "150 m" / "492 ft".
    func length(_ meters: Double) -> String {
        switch self {
        case .metric: return text(meters, UnitLength.meters, digits: 0)
        case .imperial: return text(Measurement(value: meters, unit: UnitLength.meters).converted(to: .feet).value, UnitLength.feet, digits: 0)
        }
    }

    /// "54 km/h" / "34 mph", from metres per second.
    func speed(_ metersPerSecond: Double) -> String {
        let v = Measurement(value: metersPerSecond, unit: UnitSpeed.metersPerSecond)
        switch self {
        case .metric: return text(v.converted(to: .kilometersPerHour).value, UnitSpeed.kilometersPerHour, digits: 0)
        case .imperial: return text(v.converted(to: .milesPerHour).value, UnitSpeed.milesPerHour, digits: 0)
        }
    }

    // The place-radius slider reads in metres or feet; these convert to and from the metres the server stores.
    var radiusRange: ClosedRange<Double> { self == .imperial ? 100...3300 : 25...1000 }
    var radiusStep: Double { self == .imperial ? 100 : 25 }
    func radiusToMeters(_ shown: Double) -> Double { self == .imperial ? (shown * 0.3048).rounded() : shown }
    func radiusFromMeters(_ meters: Double) -> Double { self == .imperial ? (meters / 0.3048).rounded() : meters }
}
