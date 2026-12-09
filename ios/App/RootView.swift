import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if !model.isSignedIn {
            OnboardingView()
        } else if !model.onboardingDone {
            PermissionsView(isOnboarding: true)
        } else {
            MainTabs()
        }
    }
}

struct MainTabs: View {
    var body: some View {
        TabView {
            MapScreen().tabItem { Label("Map", systemImage: "map") }
            ActivityView().tabItem { Label("Activity", systemImage: "waveform.path.ecg") }
            SettingsView().tabItem { Label("Me", systemImage: "person.crop.circle") }
        }
        .tint(.hearth)
    }
}
