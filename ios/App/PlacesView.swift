import MapKit
import SwiftUI

/// Everyone can see the household's places. Admins can add, move, resize and delete them.
struct PlacesView: View {
    @Environment(AppModel.self) private var model
    @State private var editing: PlaceDraft?

    private var isAdmin: Bool { model.store.me?.role == .admin }

    var body: some View {
        List {
            ForEach(model.store.places) { p in
                Button { if isAdmin { editing = PlaceDraft(p) } } label: {
                    HStack {
                        VStack(alignment: .leading) {
                            Text(p.name).foregroundStyle(.primary)
                            Text("\(model.store.units.length(Double(p.radiusM))) radius").font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        if isAdmin { Image(systemName: "chevron.right").font(.caption).foregroundStyle(.tertiary) }
                    }
                }
                // Plain, so the row uses normal text colours instead of the amber tint (unreadable in dark mode).
                .buttonStyle(.plain)
            }
            if model.store.places.isEmpty {
                Text(isAdmin ? "Add Home, School and other places to get arrive and leave alerts." : "No places yet. An admin can add them.")
                    .foregroundStyle(.secondary)
            }
            if !isAdmin {
                Text("Only admins can add or edit places.").font(.footnote).foregroundStyle(.secondary)
            }
        }
        .navigationTitle("Places")
        .toolbar {
            if isAdmin { Button { editing = PlaceDraft() } label: { Label("Add place", systemImage: "plus") } }
        }
        .sheet(item: $editing) { draft in PlaceEditor(draft: draft) }
    }
}

struct PlaceDraft: Identifiable {
    var id = UUID().uuidString
    var placeId: String?
    var name = ""
    var coordinate: CLLocationCoordinate2D?
    var radius = 150.0

    init() {}
    init(_ p: Place) {
        placeId = p.id; name = p.name; radius = Double(p.radiusM)
        coordinate = .init(latitude: p.lat, longitude: p.lon)
    }
}

private struct PlaceBody: Encodable { var name: String; var lat: Double; var lon: Double; var radiusM: Int }

struct PlaceEditor: View {
    @Environment(AppModel.self) private var model
    private var units: Units { model.store.units }
    @Environment(\.dismiss) private var dismiss
    @State var draft: PlaceDraft
    @State private var camera: MapCameraPosition = .automatic
    @State private var error: String?
    @State private var busy = false
    @State private var confirmDelete = false

    private var ready: Bool { draft.coordinate != nil && !draft.name.trimmingCharacters(in: .whitespaces).isEmpty }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                MapReader { proxy in
                    Map(position: $camera) {
                        // Other places for context; the one being edited is drawn from the draft.
                        ForEach(model.store.places.filter { $0.id != draft.placeId }) { p in
                            MapCircle(center: .init(latitude: p.lat, longitude: p.lon), radius: Double(p.radiusM))
                                .foregroundStyle(.gray.opacity(0.15)).stroke(.gray, lineWidth: 1)
                        }
                        if let c = draft.coordinate {
                            MapCircle(center: c, radius: draft.radius).foregroundStyle(Color.hearth.opacity(0.2)).stroke(Color.hearth, lineWidth: 2)
                            Marker(draft.name.isEmpty ? "New place" : draft.name, coordinate: c).tint(Color.hearth)
                        }
                    }
                    .onTapGesture { point in
                        if let c = proxy.convert(point, from: .local) { draft.coordinate = c }
                    }
                }
                Form {
                    TextField("Name (Home, School, Church…)", text: $draft.name)
                    VStack(alignment: .leading) {
                        Text("Radius: \(units.length(draft.radius))").font(.subheadline)
                        Slider(value: Binding(get: { units.radiusFromMeters(draft.radius) }, set: { draft.radius = units.radiusToMeters($0) }),
                               in: units.radiusRange, step: units.radiusStep).tint(.hearth)
                    }
                    Text(draft.coordinate == nil ? "Tap the map to place it." : "Tap the map to move it.")
                        .font(.footnote).foregroundStyle(.secondary)
                    Button("Use my current location") { useMyLocation() }
                    if let error { Text(error).font(.footnote).foregroundStyle(.red) }
                    if draft.placeId != nil {
                        Button("Delete place", role: .destructive) { confirmDelete = true }
                    }
                }
                .frame(maxHeight: 320)
            }
            .navigationTitle(draft.placeId == nil ? "New place" : "Edit place").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Save") { Task { await save() } }.disabled(!ready || busy) }
            }
            .confirmationDialog("Delete \"\(draft.name)\"?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Delete", role: .destructive) { Task { await delete() } }
            }
            .onAppear {
                let start = draft.coordinate ?? model.location.lastFix?.coordinate
                if let start {
                    camera = .region(MKCoordinateRegion(center: start, latitudinalMeters: 1200, longitudinalMeters: 1200))
                }
            }
        }
    }

    private func useMyLocation() {
        guard let c = model.location.lastFix?.coordinate else { error = "No location fix yet."; return }
        error = nil
        draft.coordinate = c
        withAnimation { camera = .region(MKCoordinateRegion(center: c, latitudinalMeters: 1200, longitudinalMeters: 1200)) }
    }

    private func save() async {
        guard let api = model.api, let c = draft.coordinate else { return }
        busy = true; error = nil
        let body = PlaceBody(name: draft.name.trimmingCharacters(in: .whitespaces), lat: c.latitude, lon: c.longitude, radiusM: Int(draft.radius))
        do {
            let _: Place = try await api.send(draft.placeId == nil ? "POST" : "PATCH", "/v1/places" + (draft.placeId.map { "/\($0)" } ?? ""), body)
            await model.store.reload()
            dismiss()
        } catch { self.error = error.localizedDescription }
        busy = false
    }

    private func delete() async {
        guard let api = model.api, let id = draft.placeId else { return }
        busy = true
        do { try await api.send("DELETE", "/v1/places/\(id)"); await model.store.reload(); dismiss() }
        catch { self.error = error.localizedDescription }
        busy = false
    }
}
