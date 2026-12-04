// The app's folder: where `files.*` (src/bridge.tjs) reads and writes the player's own
// documents. One flat folder; a name is one plain file name and never a path, whatever the
// page sends. Foundation only.
//
// The folder is watched, so a file that arrives from outside the app (the player in the
// Files app or Finder, later another device through iCloud) is reported, and the app's own
// writes are not: after each of its own changes the shell takes a new picture of the folder,
// and a change is only reported when the folder no longer matches the last picture.

import Foundation

@MainActor
final class AppFolder {
    let url: URL
    /// What the folder is: "folder" (the player can find it) or "private".
    let kind: String
    let visible: Bool
    var onChange: () -> Void = {}

    private var picture: [String] = []
    private var source: DispatchSourceFileSystemObject?
    private var pending = false

    init(url: URL, kind: String, visible: Bool) {
        self.url = url
        self.kind = kind
        self.visible = visible
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        picture = snapshot()
        watch()
    }

    // One plain file name: not empty, no leading dot, no separator, no control character.
    nonisolated static func plain(_ name: String) -> Bool {
        !name.isEmpty && !name.hasPrefix(".") && !name.contains("/") && !name.contains("\\")
            && name.unicodeScalars.allSatisfy { $0.value >= 0x20 && $0.value != 0x7f }
    }

    private func file(_ method: String, _ name: String) throws -> URL {
        guard AppFolder.plain(name) else {
            throw BridgeError(message: "\(method): that is not a plain file name")
        }
        return url.appendingPathComponent(name, isDirectory: false)
    }

    private func entries() -> [(name: String, size: Int, modified: Double)] {
        let keys: [URLResourceKey] = [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey]
        let found = (try? FileManager.default.contentsOfDirectory(at: url, includingPropertiesForKeys: keys)) ?? []
        return found.compactMap { item in
            guard AppFolder.plain(item.lastPathComponent),
                  let values = try? item.resourceValues(forKeys: Set(keys)), values.isRegularFile == true
            else { return nil }
            let modified = (values.contentModificationDate ?? Date(timeIntervalSince1970: 0)).timeIntervalSince1970
            return (item.lastPathComponent, values.fileSize ?? 0, (modified * 1000).rounded())
        }.sorted { $0.name < $1.name }
    }

    func list() -> [[String: Any]] {
        entries().map { ["name": $0.name, "size": $0.size, "modified": $0.modified] }
    }

    func read(_ name: String) throws -> Data? {
        let file = try file("files.read", name)
        guard FileManager.default.fileExists(atPath: file.path) else { return nil }
        return try Data(contentsOf: file)
    }

    func write(_ name: String, _ data: Data) throws {
        // .atomic writes beside the file and renames, so a reader sees the old file or the new.
        try data.write(to: try file("files.write", name), options: .atomic)
        picture = snapshot()
    }

    func remove(_ name: String) throws {
        let file = try file("files.remove", name)
        if FileManager.default.fileExists(atPath: file.path) {
            try FileManager.default.removeItem(at: file)
        }
        picture = snapshot()
    }

    #if DEBUG
    // A fresh state for the contract suite: only its own files go, never the player's.
    func removeContractFiles() {
        for entry in entries() where entry.name.hasPrefix("contract-") {
            try? FileManager.default.removeItem(at: url.appendingPathComponent(entry.name))
        }
        picture = snapshot()
    }

    // A file arrives as something other than this app would put it there: written without
    // telling the folder's picture, so it is the watcher that notices.
    func writeFromOutside(_ name: String, _ data: Data) throws {
        try data.write(to: try file("debug.file", name), options: .atomic)
    }
    #endif

    // Stops watching. A folder that is replaced must be closed first: its watcher outlives
    // the last reference to it otherwise, and would go on reporting against an old picture.
    func close() {
        source?.cancel()
        source = nil
    }

    private func snapshot() -> [String] {
        entries().map { "\($0.name)\t\($0.size)\t\($0.modified)" }
    }

    // The folder changed on disk. Several events arrive for one change, so wait a moment,
    // then compare with the last picture and only speak if it differs.
    private func watch() {
        let descriptor = open(url.path, O_EVTONLY)
        guard descriptor >= 0 else { return }
        let source = DispatchSource.makeFileSystemObjectSource(
            fileDescriptor: descriptor, eventMask: [.write, .rename, .delete, .extend], queue: .main)
        source.setEventHandler { [weak self] in
            MainActor.assumeIsolated {
                guard let self, !self.pending, self.source != nil else { return }
                self.pending = true
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                    MainActor.assumeIsolated {
                        self.pending = false
                        guard self.source != nil else { return }
                        let now = self.snapshot()
                        if now != self.picture {

                            self.picture = now
                            self.onChange()
                        }
                    }
                }
            }
        }
        source.setCancelHandler { Darwin.close(descriptor) }
        source.resume()
        self.source = source
    }
}
