import SwiftUI

struct ActivityView: View {
    @Environment(AppModel.self) private var model

    private var days: [(Date, [EventItem])] {
        Dictionary(grouping: model.store.events) { Calendar.current.startOfDay(for: $0.ts) }
            .sorted { $0.key > $1.key }
            .map { ($0.key, $0.value.sorted { $0.ts > $1.ts }) }
    }

    private func icon(_ type: String) -> String {
        ["arrive": "mappin.circle.fill", "leave": "figure.walk", "paused": "pause.circle.fill", "resumed": "play.circle.fill",
         "stale": "antenna.radiowaves.left.and.right.slash", "permission_revoked": "location.slash.fill"][type] ?? "circle"
    }

    var body: some View {
        NavigationStack {
            List {
                ForEach(days, id: \.0) { day, events in
                    Section(day.formatted(.dateTime.weekday(.wide).month().day())) {
                        ForEach(events) { e in
                            HStack(spacing: 12) {
                                Image(systemName: icon(e.type)).foregroundStyle(Color.hearth).frame(width: 24)
                                Text(describe(e, name: model.store.member(e.userId)?.name ?? "Someone")).font(.subheadline)
                                Spacer()
                                Text(e.ts, style: .time).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
            .overlay { if model.store.events.isEmpty { ContentUnavailableView("No activity yet", systemImage: "waveform.path.ecg", description: Text("Arrivals and departures show up here.")) } }
            .navigationTitle("Activity")
            .refreshable { await model.store.reload() }
        }
    }
}
