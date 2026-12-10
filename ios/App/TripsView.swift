import MapKit
import SwiftUI

/// "45 km/h" or "28 mph", by the phone's region.
func speedText(_ metersPerSecond: Double) -> String {
    let unit: UnitSpeed = Locale.current.measurementSystem == .us ? .milesPerHour : .kilometersPerHour
    return Measurement(value: metersPerSecond, unit: UnitSpeed.metersPerSecond).converted(to: unit)
        .formatted(.measurement(width: .abbreviated, usage: .asProvided, numberFormatStyle: .number.precision(.fractionLength(0))))
}

func distanceText(_ meters: Double) -> String {
    Measurement(value: meters, unit: UnitLength.meters).formatted(.measurement(width: .abbreviated, usage: .road))
}

extension Trip {
    /// "Home → School". An unnamed end is just "Away"; a trip in progress has no end yet.
    var title: String { "\(startPlace ?? "Away") → \(isActive ? "…" : (endPlace ?? "Away"))" }
    var modeName: String { mode.map { ["walk": "Walk", "bike": "Ride", "drive": "Drive"][$0.rawValue]! } ?? "In progress" }
    var modeIcon: String { ["walk": "figure.walk", "bike": "bicycle", "drive": "car.fill"][mode?.rawValue ?? "drive"]! }
    var duration: TimeInterval { (endedAt ?? Date()).timeIntervalSince(startedAt) }
}

private func durationText(_ seconds: TimeInterval) -> String {
    Duration.seconds(max(60, seconds)).formatted(.units(allowed: [.hours, .minutes], width: .abbreviated))
}

struct TripRow: View {
    let trip: Trip
    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: trip.modeIcon).foregroundStyle(Color.hearth).frame(width: 24)
            VStack(alignment: .leading, spacing: 2) {
                Text(trip.title).font(.subheadline)
                Text("\(trip.modeName) · \(trip.startedAt.formatted(date: .omitted, time: .shortened))\(trip.isActive ? "" : " · " + durationText(trip.duration))")
                    .font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            Text(distanceText(trip.distanceM)).font(.subheadline).foregroundStyle(.secondary)
        }
    }
}

/// One person's trips, newest first, loaded a page at a time.
struct TripsView: View {
    @Environment(AppModel.self) private var model
    let memberId: String
    @State private var trips: [Trip] = []
    @State private var loading = true
    @State private var more = false
    private let pageSize = 30

    private var days: [(Date, [Trip])] {
        Dictionary(grouping: trips) { Calendar.current.startOfDay(for: $0.startedAt) }
            .sorted { $0.key > $1.key }.map { ($0.key, $0.value.sorted { $0.startedAt > $1.startedAt }) }
    }

    var body: some View {
        List {
            ForEach(days, id: \.0) { day, items in
                Section(day.formatted(.dateTime.weekday(.wide).month().day())) {
                    ForEach(items) { t in NavigationLink { TripDetailView(trip: t) } label: { TripRow(trip: t) } }
                }
            }
            if more { Button("Load more") { Task { await load() } } }
        }
        .overlay {
            if loading && trips.isEmpty { ProgressView() }
            else if trips.isEmpty { ContentUnavailableView("No trips yet", systemImage: "car", description: Text("Trips appear here after someone drives, rides or walks somewhere.")) }
        }
        .navigationTitle("Trips")
        .task(id: model.store.member(memberId)?.tripSince) { trips = []; await load() }
    }

    private func load() async {
        var path = "/v1/trips?user_id=\(memberId)&limit=\(pageSize)"
        if let last = trips.last {
            let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            path += "&before=\(f.string(from: last.startedAt))"
        }
        let page: [Trip] = (try? await model.api?.get(path)) ?? []
        trips += page
        more = page.count == pageSize
        loading = false
    }
}

struct TripDetailView: View {
    @Environment(AppModel.self) private var model
    let trip: Trip
    @State private var path: [CLLocationCoordinate2D] = []

    private var start: CLLocationCoordinate2D { .init(latitude: trip.startLat, longitude: trip.startLon) }
    private var end: CLLocationCoordinate2D? { trip.endLat.flatMap { lat in trip.endLon.map { .init(latitude: lat, longitude: $0) } } }
    private var average: Double { trip.duration > 0 ? trip.distanceM / trip.duration : 0 }

    var body: some View {
        List {
            Section {
                Map {
                    if path.count > 1 { MapPolyline(coordinates: path).stroke(Color.hearth, lineWidth: 5) }
                    Marker("Start", coordinate: start).tint(.green)
                    if let end { Marker("End", coordinate: end).tint(.red) }
                }
                .frame(height: 260).listRowInsets(.init())
            }
            Section {
                LabeledContent("Type", value: trip.modeName)
                LabeledContent("Distance", value: distanceText(trip.distanceM))
                LabeledContent("Time", value: durationText(trip.duration))
                LabeledContent("Average speed", value: speedText(average))
                LabeledContent("Top speed", value: speedText(trip.maxSpeed))
            }
            Section {
                LabeledContent("From", value: trip.startPlace ?? "Away")
                LabeledContent("To", value: trip.isActive ? "On the way" : (trip.endPlace ?? "Away"))
                LabeledContent("Started", value: trip.startedAt.formatted(date: .abbreviated, time: .shortened))
                if let e = trip.endedAt { LabeledContent("Ended", value: e.formatted(date: .abbreviated, time: .shortened)) }
            }
        }
        .navigationTitle(trip.title).navigationBarTitleDisplayMode(.inline)
        .task {
            if let p: TripPath = try? await model.api?.get("/v1/trips/\(trip.id)") {
                path = p.path.compactMap { $0.count == 2 ? .init(latitude: $0[0], longitude: $0[1]) : nil }
            }
        }
    }
}
