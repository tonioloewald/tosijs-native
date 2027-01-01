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
    private var waiting = false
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
        waiting = false
    }

    // The app's name and the system's spinner, where the list would be: it was blank (a tester's car,
    // 2027-01-01). A car draws no picture in an empty list, so not the icon.
    private func loading() -> CPListTemplate {
        let list = named()
        if #available(iOS 18.4, *) { list.showsSpinnerWhileEmpty = true }
        return list
    }

    private func named() -> CPListTemplate {
        let list = CPListTemplate(title: nil, sections: [])
        list.emptyViewTitleVariants = [Self.name]
        return list
    }

    private static var name: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? ""
    }

    private func draw() {
        guard let car else { return }
        // The page hasn't given its library yet: it is starting, perhaps with the phone locked.
        if !Library.shared.given {
            if !waiting { car.setRootTemplate(loading(), animated: false, completion: nil) }
            waiting = true
            return
        }
        waiting = false
        let tabs = Library.shared.tabs
        guard tabs != drawn else { return }
        let before = drawn ?? []
        drawn = tabs
        // A list already on the car's screen is updated in place, so it keeps its scroll, and one
        // that didn't change is left alone.
        if !tabs.isEmpty, before.map(\.id) == tabs.map(\.id), before.map(\.title) == tabs.map(\.title) {
            for (place, (was, tab)) in zip(before, tabs).enumerated() where was != tab {
                lists[tab.id]?.emptyViewTitleVariants = tab.empty.map { [$0] } ?? []
                lists[tab.id]?.updateSections([CPListSection(items: rows(tab, place))])
            }
            return
        }
        lists = [:]
        let templates = tabs.prefix(CPTabBarTemplate.maximumTabCount).enumerated().map { place, tab in
            let list = CPListTemplate(title: tab.title, sections: [CPListSection(items: rows(tab, place))])
            list.emptyViewTitleVariants = tab.empty.map { [$0] } ?? []
            list.tabTitle = tab.title
            list.tabImage = UIImage(systemName: Self.symbol(tab.icon))
            lists[tab.id] = list
            return list
        }
        // One tab, or none, needs no tab bar.
        let root: CPTemplate = templates.count > 1
            ? CPTabBarTemplate(templates: templates)
            : templates.first ?? named()
        car.setRootTemplate(root, animated: false, completion: nil)
    }

    // `place`: which tab it is. The first is what a car opens on, so its pictures are fetched first.
    private func rows(_ tab: LibraryTab, _ place: Int) -> [CPListItem] {
        let scale = max(1, car?.carTraitCollection.displayScale ?? 2)
        return tab.items.prefix(CPListTemplate.maximumItemCount).map { item in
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
            if let artwork = item.artwork {
                Artwork.load(artwork.absoluteString, scale: scale, order: place + 1) { [weak row] image in row?.setImage(image) }
            }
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

// Rows' pictures, at the size a car draws and its screen's own density, each made once while the app
// runs. What may be fetched, how much, how often, and what is kept is Pictures.swift's.
@MainActor
enum Artwork {
    private static let made = NSCache<NSString, UIImage>()

    static func load(_ link: String, scale: CGFloat, order: Int, _ done: @escaping @MainActor (UIImage) -> Void) {
        let size = CPListItem.maximumImageSize
        let side = Int((max(size.width, size.height) * scale).rounded(.up))
        let key = "\(side) \(link)" as NSString
        if let image = made.object(forKey: key) { return done(image) }
        let entries = Library.shared.entries
        Task {
            guard let data = await Pictures.shared.data(link, entries: entries, order: order) else { return }
            if let image = made.object(forKey: key) { return done(image) }
            guard let small = await Task.detached(operation: { smallPicture(data, side: side) }).value else { return }
            let image = UIImage(cgImage: small, scale: scale, orientation: .up)
            made.setObject(image, forKey: key)
            done(image)
        }
    }
}
