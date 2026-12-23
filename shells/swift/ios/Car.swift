// The car's screen: CarPlay's own lists, drawn from the page's library. In an app whose config
// declares `car` only (bin/ios.ts compiles this file in, with the CarPlay audio entitlement,
// which Apple grants on request, and the scene in Info.plist).
//
// The page draws nothing here: a car takes only the system's templates. A tab is a list, a row
// asks the page to play it, and the system's Now Playing screen shows what NowPlaying already
// tells it. A car can start the app with the phone locked, so the page is started with no window
// if it isn't running (AppPage), and the lists fill in when it gives its library.

import CarPlay
import UIKit

@objc(CarSceneDelegate)
final class CarSceneDelegate: UIResponder, CPTemplateApplicationSceneDelegate {
    private var car: CPInterfaceController?
    private var lists: [String: CPListTemplate] = [:]
    private var drawn: [LibraryTab]?
    private var listening = false

    func templateApplicationScene(_ scene: CPTemplateApplicationScene, didConnect car: CPInterfaceController) {
        self.car = car
        AppPage.needed()
        if !listening {
            listening = true
            Library.shared.changed.append { [weak self] in self?.draw() }
        }
        draw()
    }

    func templateApplicationScene(_ scene: CPTemplateApplicationScene, didDisconnectInterfaceController car: CPInterfaceController) {
        self.car = nil
        lists = [:]
        drawn = nil
    }

    private func draw() {
        guard let car else { return }
        let tabs = Library.shared.tabs
        guard tabs != drawn else { return }
        let sameTabs = drawn?.map(\.id) == tabs.map(\.id) && drawn?.map(\.title) == tabs.map(\.title)
        drawn = tabs
        // A list already on the car's screen is updated in place, so it keeps its scroll.
        if sameTabs, !tabs.isEmpty {
            for tab in tabs { lists[tab.id]?.updateSections([CPListSection(items: rows(tab))]) }
            return
        }
        lists = [:]
        let templates = tabs.prefix(CPTabBarTemplate.maximumTabCount).map { tab in
            let list = CPListTemplate(title: tab.title, sections: [CPListSection(items: rows(tab))])
            list.tabTitle = tab.title
            list.tabImage = UIImage(systemName: Self.symbol(tab.icon))
            lists[tab.id] = list
            return list
        }
        // One tab, or a page that has given none yet, needs no tab bar.
        let root: CPTemplate = templates.count > 1
            ? CPTabBarTemplate(templates: templates)
            : templates.first ?? CPListTemplate(title: Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String, sections: [])
        car.setRootTemplate(root, animated: false, completion: nil)
    }

    private func rows(_ tab: LibraryTab) -> [CPListItem] {
        tab.items.prefix(CPListTemplate.maximumItemCount).map { item in
            let row = CPListItem(text: item.title, detailText: item.subtitle)
            row.isPlaying = item.playing
            if let progress = item.progress { row.playbackProgress = progress }
            // The car shows a spinner on the row until `done`.
            row.handler = { [weak self] _, done in
                Task { @MainActor in
                    let status = await Library.shared.ask(id: item.id, from: "car", seconds: 20)
                    if status == "playing" { self?.showPlaying() }
                    done()
                }
            }
            if let artwork = item.artwork { Artwork.load(artwork) { [weak row] image in row?.setImage(image) } }
            return row
        }
    }

    private func showPlaying() {
        guard let car, !car.templates.contains(CPNowPlayingTemplate.shared) else { return }
        car.pushTemplate(CPNowPlayingTemplate.shared, animated: true, completion: nil)
    }

    // The library's icon names (LIBRARY_ICONS in src/library.tjs) as SF Symbols.
    private static func symbol(_ icon: String?) -> String {
        switch icon {
        case "queue": return "list.bullet"
        case "shows": return "square.grid.2x2"
        case "recent": return "clock"
        case "downloads": return "arrow.down.circle"
        case "favorites": return "star"
        case "search": return "magnifyingglass"
        default: return "music.note.list"
        }
    }
}

// Rows' pictures, each fetched once while the app runs, at the size a car draws.
@MainActor
enum Artwork {
    private static let kept = NSCache<NSURL, UIImage>()

    static func load(_ url: URL, _ done: @escaping @MainActor (UIImage) -> Void) {
        if let image = kept.object(forKey: url as NSURL) { return done(image) }
        let size = CPListItem.maximumImageSize
        Task {
            guard let (data, response) = try? await URLSession.shared.data(from: url),
                  (response as? HTTPURLResponse)?.statusCode == 200, data.count < 10_000_000,
                  let image = await UIImage(data: data)?.byPreparingThumbnail(ofSize: size)
            else { return }
            kept.setObject(image, forKey: url as NSURL)
            done(image)
        }
    }
}
