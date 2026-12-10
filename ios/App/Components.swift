import SwiftUI

extension Color {
    /// The brand colour. Dark amber (#b45309) on light backgrounds is unreadable on dark ones, so dark mode
    /// uses a lighter amber (#f59e0b), matching the Android dark theme.
    static let hearth = Color(uiColor: UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(red: 0.961, green: 0.620, blue: 0.043, alpha: 1)
            : UIColor(red: 0.706, green: 0.325, blue: 0.035, alpha: 1)
    })
}

/// A person's photo, or their initials on a colour derived from their id (same palette as the web app).
struct AvatarView: View {
    @Environment(AppModel.self) private var model
    let member: Member
    var size: CGFloat = 40
    @State private var photo: UIImage?
    private static let palette: [Color] = [.init(hex: 0xb45309), .init(hex: 0x0f766e), .init(hex: 0x7c3aed), .init(hex: 0xbe123c),
                                           .init(hex: 0x1d4ed8), .init(hex: 0x4d7c0f), .init(hex: 0xc2410c), .init(hex: 0x0e7490)]

    private var ring: Color { member.isPaused ? .gray : member.stale ? .orange : .green }
    private var initials: String { member.name.split(separator: " ").prefix(2).compactMap { $0.first }.map(String.init).joined().uppercased() }
    private var color: Color { Self.palette[member.id.unicodeScalars.reduce(0) { $0 + Int($1.value) } % Self.palette.count] }

    var body: some View {
        Group {
            if let photo = photo ?? AvatarStore.shared.cached(member) {
                Image(uiImage: photo).resizable().scaledToFill()
            } else {
                Text(initials).font(.system(size: size * 0.38, weight: .semibold)).foregroundStyle(.white)
            }
        }
            .frame(width: size, height: size)
            .background(color)
            .clipShape(Circle())
            .task(id: member.avatarAt) { photo = await AvatarStore.shared.image(for: member, api: model.api) }
            .overlay(Circle().stroke(ring, lineWidth: 3))
            .opacity(member.isPaused || member.stale ? 0.75 : 1)
    }
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double((hex >> 16) & 0xff) / 255, green: Double((hex >> 8) & 0xff) / 255, blue: Double(hex & 0xff) / 255)
    }
}

/// "At Home · 5 min ago", "Sharing paused", etc.
func status(of m: Member, places: [Place], units: Units) -> (text: String, color: Color) {
    if m.isPaused { return ("Sharing paused", .gray) }
    guard let loc = m.location else { return ("No location yet", .gray) }
    let at = m.placeIds.compactMap { id in places.first { $0.id == id }?.name }.joined(separator: ", ")
    let when = loc.at.formatted(.relative(presentation: .numeric, unitsStyle: .abbreviated))
    if m.stale { return ("Not reporting · \(when)", .orange) }
    if m.tripSince != nil {
        let speed = loc.speed.map { " · \(units.speed($0))" } ?? ""
        return ("On a trip\(speed)", .green)
    }
    return ("\(at.isEmpty ? "Away" : "At \(at)") · \(when)", .green)
}

struct BatteryLabel: View {
    let level: Double?
    var body: some View {
        if let level {
            Label("\(Int(level * 100))%", systemImage: level < 0.2 ? "battery.25percent" : "battery.100percent")
                .labelStyle(.titleAndIcon).font(.caption).foregroundStyle(level < 0.2 ? .red : .secondary)
        }
    }
}

/// Shows whether this phone is sharing. Tap to fix permission problems. Sharing is never silent.
struct SharingBanner: View {
    @Environment(AppModel.self) private var model
    @State private var showPermissions = false

    var body: some View {
        let (text, color, icon): (String, Color, String) = switch model.sharing {
        case .active: ("Sharing your location", .green, "location.fill")
        case .paused: ("Sharing paused", .gray, "pause.circle.fill")
        case .needsPermission: ("Location is off or limited · tap to fix", .red, "exclamationmark.triangle.fill")
        case .starting: ("Set up location sharing", .orange, "location.slash")
        }
        Button { if model.sharing == .needsPermission || model.sharing == .starting { showPermissions = true } } label: {
            Label(text, systemImage: icon).font(.footnote.weight(.medium)).foregroundStyle(color)
                .padding(.horizontal, 12).padding(.vertical, 6).background(.regularMaterial, in: Capsule())
        }
        .buttonStyle(.plain)
        .sheet(isPresented: $showPermissions) { PermissionsView(isOnboarding: false) }
    }
}
