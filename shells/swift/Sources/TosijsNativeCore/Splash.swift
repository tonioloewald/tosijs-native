// The launch screen over the web view, until the page is ready (`native.ready()`, which is
// `splash.hide`), or three seconds after it loaded for a page that never says so. The same
// colour and image as the system's launch screen (the storyboard bin/ios.ts compiles), so
// the player sees one screen: without it a WKWebView shows white from its first commit until
// the page paints (spikes/location-apple.md, Q5, about 1.6 s with the page held back).
//
// A subview of the web view itself, on top of its content, so neither app (iOS, macOS)
// rearranges its window for it. The image is `LaunchImage` in the bundle, written by the
// build; an unbundled debug binary has none and shows the colour.

import WebKit
#if os(iOS)
import UIKit
#else
import AppKit
#endif

@MainActor
final class Splash {
    #if os(iOS)
    private var cover: UIView?
    #else
    private var cover: NSView?
    #endif

    // `launch` is the bundled config's: { background, darkBackground, image, fit, width }, or with no
    // image { name, text, darkText }: the app's icon (the same LaunchImage) and its name under it, as
    // the storyboard draws them (LAUNCH_ICON in bin/launch.ts). The colour follows the system into dark mode (darkBackground), as the
    // launch storyboard's named colour does.
    func show(over webView: WKWebView, _ launch: [String: Any]?) {
        guard let launch, cover == nil else { return }
        let light = colour(launch["background"] as? String ?? "#ffffff")
        let dark = colour(launch["darkBackground"] as? String ?? launch["background"] as? String ?? "#ffffff")
        let fit = launch["fit"] as? String ?? "center"
        let width = launch["width"] as? Double ?? 200
        let withImage = launch["image"] as? Bool ?? false
        let name = launch["name"] as? String
        let text = colour(launch["text"] as? String ?? "#000000")
        let darkText = colour(launch["darkText"] as? String ?? "#000000")
        #if os(iOS)
        let view = UIView(frame: webView.bounds)
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.backgroundColor = UIColor { traits in
            let rgb = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: rgb.0, green: rgb.1, blue: rgb.2, alpha: 1)
        }
        if withImage, let image = UIImage(named: "LaunchImage") {
            let imageView = UIImageView(image: image)
            imageView.translatesAutoresizingMaskIntoConstraints = false
            imageView.clipsToBounds = true
            view.addSubview(imageView)
            if fit == "center" {
                let aspect = image.size.height / max(image.size.width, 1)
                imageView.contentMode = .scaleAspectFit
                NSLayoutConstraint.activate([
                    imageView.centerXAnchor.constraint(equalTo: view.centerXAnchor),
                    imageView.centerYAnchor.constraint(equalTo: view.centerYAnchor),
                    imageView.widthAnchor.constraint(equalToConstant: width),
                    imageView.heightAnchor.constraint(equalToConstant: width * aspect),
                ])
            } else {
                imageView.contentMode = fit == "cover" ? .scaleAspectFill : .scaleAspectFit
                NSLayoutConstraint.activate([
                    imageView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
                    imageView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
                    imageView.topAnchor.constraint(equalTo: view.topAnchor),
                    imageView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
                ])
            }
        }
        if let name {
            let label = UILabel()
            label.text = name
            label.font = .systemFont(ofSize: 22, weight: .semibold)
            label.textColor = UIColor { traits in
                let rgb = traits.userInterfaceStyle == .dark ? darkText : text
                return UIColor(red: rgb.0, green: rgb.1, blue: rgb.2, alpha: 1)
            }
            label.textAlignment = .center
            label.numberOfLines = 2
            let icon = UIImageView(image: UIImage(named: "LaunchImage"))
            for part in [icon, label] {
                part.translatesAutoresizingMaskIntoConstraints = false
                view.addSubview(part)
            }
            NSLayoutConstraint.activate([
                icon.centerXAnchor.constraint(equalTo: view.centerXAnchor),
                icon.centerYAnchor.constraint(equalTo: view.centerYAnchor),
                icon.widthAnchor.constraint(equalToConstant: 120),
                icon.heightAnchor.constraint(equalToConstant: 120),
                label.centerXAnchor.constraint(equalTo: view.centerXAnchor),
                label.topAnchor.constraint(equalTo: icon.bottomAnchor, constant: 20),
                label.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 32),
                view.trailingAnchor.constraint(greaterThanOrEqualTo: label.trailingAnchor, constant: 32),
            ])
        }
        webView.addSubview(view)
        #else
        let view = NSView(frame: webView.bounds)
        view.autoresizingMask = [.width, .height]
        view.wantsLayer = true
        // A layer's colour is fixed when set: the appearance the app opens in decides it, and
        // the cover is gone long before anyone could switch.
        let darkMode = NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        let rgb = darkMode ? dark : light
        view.layer?.backgroundColor = CGColor(srgbRed: rgb.0, green: rgb.1, blue: rgb.2, alpha: 1)
        if withImage, let image = NSImage(named: "LaunchImage"),
           let picture = image.cgImage(forProposedRect: nil, context: nil, hints: nil) {
            let layer = CALayer()
            layer.contents = picture
            if fit == "center" {
                let aspect = image.size.height / max(image.size.width, 1)
                layer.contentsGravity = .resizeAspect
                layer.bounds = CGRect(x: 0, y: 0, width: width, height: width * aspect)
                layer.position = CGPoint(x: view.bounds.midX, y: view.bounds.midY)
                layer.autoresizingMask = [.layerMinXMargin, .layerMaxXMargin, .layerMinYMargin, .layerMaxYMargin]
            } else {
                layer.contentsGravity = fit == "cover" ? .resizeAspectFill : .resizeAspect
                layer.frame = view.bounds
                layer.autoresizingMask = [.layerWidthSizable, .layerHeightSizable]
                layer.masksToBounds = true
            }
            view.layer?.addSublayer(layer)
        }
        if let name {
            let label = NSTextField(wrappingLabelWithString: name)
            label.font = .systemFont(ofSize: 22, weight: .semibold)
            let rgb = darkMode ? darkText : text
            label.textColor = NSColor(srgbRed: rgb.0, green: rgb.1, blue: rgb.2, alpha: 1)
            label.alignment = .center
            label.isSelectable = false
            label.maximumNumberOfLines = 2
            let icon = NSImageView()
            icon.image = NSImage(named: "LaunchImage")
            for part in [icon, label] {
                part.translatesAutoresizingMaskIntoConstraints = false
                view.addSubview(part)
            }
            NSLayoutConstraint.activate([
                icon.centerXAnchor.constraint(equalTo: view.centerXAnchor),
                icon.centerYAnchor.constraint(equalTo: view.centerYAnchor),
                icon.widthAnchor.constraint(equalToConstant: 120),
                icon.heightAnchor.constraint(equalToConstant: 120),
                label.centerXAnchor.constraint(equalTo: view.centerXAnchor),
                label.topAnchor.constraint(equalTo: icon.bottomAnchor, constant: 20),
                label.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 32),
                view.trailingAnchor.constraint(greaterThanOrEqualTo: label.trailingAnchor, constant: 32),
            ])
        }
        webView.addSubview(view)
        #endif
        cover = view
    }

    func hide() {
        guard let going = cover else { return }
        cover = nil
        #if os(iOS)
        UIView.animate(withDuration: 0.2, animations: { going.alpha = 0 }, completion: { _ in going.removeFromSuperview() })
        #else
        NSAnimationContext.runAnimationGroup({ context in
            context.duration = 0.2
            going.animator().alphaValue = 0
        }, completionHandler: { going.removeFromSuperview() })
        #endif
    }

    private func colour(_ hex: String) -> (CGFloat, CGFloat, CGFloat) {
        let value = UInt32(hex.dropFirst(), radix: 16) ?? 0xffffff
        return (CGFloat((value >> 16) & 0xff) / 255, CGFloat((value >> 8) & 0xff) / 255, CGFloat(value & 0xff) / 255)
    }
}
