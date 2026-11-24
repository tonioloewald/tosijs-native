// Spike only: a visionOS entry point beside the unchanged TosijsNativeCore (Core.swift).
// A SwiftUI window holding the same WKWebView, a native immersive space next to it, the
// scene-phase lifecycle, and the visionOS-only StoreKit purchase call. Compile check only:
// no visionOS simulator runtime is installed, so none of this has been run.
import RealityKit
import StoreKit
import SwiftUI
import WebKit

struct WebView: UIViewRepresentable {
    let bridge: Bridge
    func makeUIView(context: Context) -> WKWebView { makeWebView(bridge: bridge) }
    func updateUIView(_ view: WKWebView, context: Context) {}
}

struct GameWindow: View {
    let bridge: Bridge
    @Environment(\.scenePhase) private var phase
    @Environment(\.openImmersiveSpace) private var openImmersiveSpace
    @Environment(\.dismissImmersiveSpace) private var dismissImmersiveSpace
    @Environment(\.purchase) private var purchase  // SwiftUI's PurchaseAction: no UIScene needed
    @Environment(\.openURL) private var openURL

    var body: some View {
        WebView(bridge: bridge)
            .onChange(of: phase) { _, now in
                // .active / .inactive / .background would become the bridge's resume / pause.
                print("scenePhase", now)
            }
            .task {
                // What `xr.enter` / `xr.exit` bridge methods would do.
                if case .opened = await openImmersiveSpace(id: "space") {
                    await dismissImmersiveSpace()
                }
            }
    }

    // products.purchase on visionOS: purchase(options:) is unavailable, so either the
    // SwiftUI action above or purchase(confirmIn: scene).
    func buy(_ product: Product, in scene: UIWindowScene) async throws -> Bool {
        let a = try await product.purchase(confirmIn: scene)
        let b = try await purchase(product)
        if case .success = a, case .success = b { return true }
        return false
    }
}

@main
struct SpikeApp: App {
    @State private var bridge = Bridge()
    var body: some SwiftUI.Scene {
        WindowGroup { GameWindow(bridge: bridge) }
            .defaultSize(width: 1280, height: 720)
        ImmersiveSpace(id: "space") {
            RealityView { content in
                content.add(ModelEntity(mesh: .generateSphere(radius: 0.1)))
            }
        }
        .immersionStyle(selection: .constant(.mixed), in: .mixed, .full)
    }
}
