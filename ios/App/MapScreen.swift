import MapKit
import SwiftUI

struct MapScreen: View {
    @Environment(AppModel.self) private var model
    @State private var camera: MapCameraPosition = .automatic
    @State private var selected: Member?
    /// Where each marker is drawn between fixes (see Motion.swift).
    @State private var motion = MotionTracker()

    private var store: Store { model.store }

    var body: some View {
        let drawn = motion.positions // read here so a moving marker re-renders the map
        Map(position: $camera) {
            ForEach(store.places) { p in
                MapCircle(center: .init(latitude: p.lat, longitude: p.lon), radius: Double(p.radiusM))
                    .foregroundStyle(Color.brand.opacity(0.15)).stroke(Color.brand, lineWidth: 1)
                Marker(p.name, systemImage: "house.fill", coordinate: .init(latitude: p.lat, longitude: p.lon)).tint(Color.brand)
            }
            ForEach(store.members) { m in
                if let loc = m.location {
                    let at = drawn[m.id] ?? LatLon(lat: loc.lat, lon: loc.lon)
                    Annotation(m.name, coordinate: .init(latitude: at.lat, longitude: at.lon)) {
                        AvatarView(member: m).onTapGesture { selected = m }
                    }
                }
            }
        }
        .mapControls { MapCompass(); MapScaleView() }
        .overlay(alignment: .top) { SharingBanner().padding(.top, 8) }
        .safeAreaInset(edge: .bottom) { strip }
        .sheet(item: $selected) { m in MemberDetailView(memberId: m.id).presentationDetents([.medium, .large]) }
        .task { await animateMarkers() }
    }

    /// Advance the markers about 15 times a second while anyone is moving, and look in a few times a second otherwise.
    private func animateMarkers() async {
        while !Task.isCancelled {
            let active = motion.advance(store.members)
            try? await Task.sleep(for: .milliseconds(active ? 66 : 250))
        }
    }

    /// Horizontal cards, one per member. Tap to fly to them.
    private var strip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                ForEach(store.members) { m in
                    let s = status(of: m, places: store.places, units: store.units)
                    Button {
                        if let loc = m.location {
                            withAnimation { camera = .camera(MapCamera(centerCoordinate: .init(latitude: loc.lat, longitude: loc.lon), distance: 1500)) }
                        }
                        selected = m
                    } label: {
                        HStack(spacing: 10) {
                            AvatarView(member: m, size: 36)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(m.name).font(.subheadline.weight(.semibold)).foregroundStyle(.primary)
                                Text(s.text).font(.caption).foregroundStyle(s.color).lineLimit(1)
                            }
                            BatteryLabel(level: m.location?.battery)
                        }
                        .padding(10)
                        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal).padding(.bottom, 4)
        }
    }
}

/// One person: current status, today's trail, and their recent events.
struct MemberDetailView: View {
    @Environment(AppModel.self) private var model
    let memberId: String
    @State private var track: [Fix] = []
    @State private var trips: [Trip] = []
    @State private var loading = true
    @State private var eta: Eta?

    private var member: Member? { model.store.member(memberId) }

    var body: some View {
        NavigationStack {
            if let m = member {
                List {
                    Section {
                        HStack(spacing: 12) {
                            AvatarView(member: m, size: 48)
                            VStack(alignment: .leading) {
                                Text(m.name).font(.headline)
                                Text(status(of: m, places: model.store.places, units: model.store.units).text).font(.subheadline).foregroundStyle(.secondary)
                            }
                            Spacer()
                            BatteryLabel(level: m.location?.battery)
                        }
                        if let eta {
                            Label("\(eta.method == "estimate" ? "~" : "")\(durationText(TimeInterval(eta.minutes * 60))) drive · \(model.store.units.distance(eta.distanceM))", systemImage: "car.fill")
                                .font(.subheadline)
                        }
                        if let p = m.locationPermission, p != "always" {
                            Label("Location permission: \(p.replacingOccurrences(of: "_", with: " "))", systemImage: "exclamationmark.triangle")
                                .foregroundStyle(.red).font(.footnote)
                        }
                    }
                    Section("Last 24 hours") {
                        if loading { ProgressView() }
                        else if track.count < 2 { Text("No movement recorded.").foregroundStyle(.secondary) }
                        else {
                            Map {
                                MapPolyline(coordinates: track.map { .init(latitude: $0.lat, longitude: $0.lon) }).stroke(.blue, lineWidth: 4)
                                if let last = track.last { Marker("Now", coordinate: .init(latitude: last.lat, longitude: last.lon)) }
                            }
                            .frame(height: 220).listRowInsets(.init())
                            Text("\(track.count) points · \(model.store.units.distance(distance(track))) travelled").font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                    Section("Trips") {
                        if trips.isEmpty { Text("No trips yet.").foregroundStyle(.secondary) }
                        ForEach(trips) { t in NavigationLink { TripDetailView(trip: t) } label: { TripRow(trip: t) } }
                        NavigationLink("All trips") { TripsView(memberId: memberId) }
                    }
                    let events = model.store.events.filter { $0.userId == memberId }.prefix(8)
                    if !events.isEmpty {
                        Section("Recent") {
                            ForEach(events) { e in
                                HStack {
                                    Text(describe(e, name: m.name)).font(.subheadline)
                                    Spacer()
                                    Text(e.ts, style: .time).font(.caption).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                }
                .navigationTitle(m.name).navigationBarTitleDisplayMode(.inline)
            }
        }
        // Refresh the short trip list when a trip starts or ends.
        .task(id: member?.tripSince) { trips = (try? await model.api?.get("/v1/trips?user_id=\(memberId)&limit=3")) ?? [] }
        // Drive time from you; refreshed whenever either of you moves.
        .task(id: "\(member?.location?.at.timeIntervalSince1970 ?? 0)|\(model.store.me?.location?.at.timeIntervalSince1970 ?? 0)") {
            guard memberId != model.store.meId, member?.location != nil, model.store.me?.location != nil else { eta = nil; return }
            eta = try? await model.api?.get("/v1/members/\(memberId)/eta")
        }
        .task {
            let from = ISO8601DateFormatter().string(from: Date().addingTimeInterval(-86400))
            track = (try? await model.api?.get("/v1/members/\(memberId)/history?from=\(from)&limit=5000")) ?? []
            loading = false
        }
    }

    private func distance(_ fixes: [Fix]) -> Double {
        zip(fixes, fixes.dropFirst()).reduce(0) { sum, pair in
            sum + CLLocation(latitude: pair.0.lat, longitude: pair.0.lon).distance(from: CLLocation(latitude: pair.1.lat, longitude: pair.1.lon))
        }
    }
}
