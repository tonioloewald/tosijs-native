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
        let before = drawn ?? []
        drawn = tabs
        // A list already on the car's screen is updated in place, so it keeps its scroll, and one
        // that didn't change is left alone.
        if !tabs.isEmpty, before.map(\.id) == tabs.map(\.id), before.map(\.title) == tabs.map(\.title) {
            for (was, tab) in zip(before, tabs) where was != tab {
                lists[tab.id]?.updateSections([CPListSection(items: rows(tab))])
            }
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
                    let said = await Library.shared.ask(id: item.id, from: "car", seconds: 20)
                    if said.status == "playing" { self?.showPlaying() }
                    done()
                }
            }
            if let artwork = item.artwork { Artwork.load(artwork.absoluteString) { [weak row] image in row?.setImage(image) } }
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

// Rows' pictures, at the size a car draws, each made once while the app runs. What may be
// fetched, how much and how often is Pictures.swift's.
@MainActor
enum Artwork {
    private static let made = NSCache<NSString, UIImage>()

    static func load(_ link: String, _ done: @escaping @MainActor (UIImage) -> Void) {
        if let image = made.object(forKey: link as NSString) { return done(image) }
        let size = CPListItem.maximumImageSize
        let entries = Library.shared.entries
        Task {
            guard let data = await Pictures.shared.data(link, entries: entries) else { return }
            if let image = made.object(forKey: link as NSString) { return done(image) }
            guard let image = await UIImage(data: data)?.byPreparingThumbnail(ofSize: size) else { return }
            made.setObject(image, forKey: link as NSString)
            done(image)
        }
    }
}
