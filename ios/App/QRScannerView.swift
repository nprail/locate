import SwiftUI
import VisionKit

/// Scans a QR code and returns its text. (Needs a real camera; unavailable in the simulator.)
struct QRScannerView: View {
    let onCode: (String) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Group {
                if DataScannerViewController.isSupported && DataScannerViewController.isAvailable {
                    Scanner(onCode: onCode)
                } else {
                    ContentUnavailableView("Camera unavailable", systemImage: "camera.fill",
                                           description: Text("Allow camera access in Settings, or paste the invite link instead."))
                }
            }
            .navigationTitle("Scan invite").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
    }

    private struct Scanner: UIViewControllerRepresentable {
        let onCode: (String) -> Void

        func makeUIViewController(context: Context) -> DataScannerViewController {
            let vc = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], isHighlightingEnabled: true)
            vc.delegate = context.coordinator
            try? vc.startScanning()
            return vc
        }
        func updateUIViewController(_ vc: DataScannerViewController, context: Context) {}
        func makeCoordinator() -> Coordinator { Coordinator(onCode) }

        final class Coordinator: NSObject, DataScannerViewControllerDelegate {
            let onCode: (String) -> Void
            private var done = false
            init(_ onCode: @escaping (String) -> Void) { self.onCode = onCode }
            func dataScanner(_ scanner: DataScannerViewController, didAdd items: [RecognizedItem], allItems: [RecognizedItem]) {
                guard !done, case .barcode(let code)? = items.first, let text = code.payloadStringValue else { return }
                done = true
                onCode(text)
            }
        }
    }
}
