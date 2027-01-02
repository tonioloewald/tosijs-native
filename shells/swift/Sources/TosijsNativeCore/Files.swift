// The app's folder: where `files.*` (src/bridge.tjs) reads and writes the player's own
// documents, or with files: 'private' the app's own data, never shown (Core.swift picks the
// folder). One flat folder; a name is one plain file name and never a path, whatever the
// page sends. Foundation only.
//
// The folder is watched, so a file that arrives from outside the app (the player in the
// Files app or Finder, or another device through iCloud) is reported, and the app's own
// writes are not: after each of its own changes the shell takes a new picture of the folder,
// and a change is only reported when the folder no longer matches the last picture.
//
// With cloudFiles, on an iPhone or iPad signed in to iCloud, the folder is in the app's iCloud
// container (`synced`): its iCloud Drive folder, or for private files a folder iCloud Drive
// doesn't list. A file another device wrote may be here only as iCloud's placeholder
// (".name.icloud") until it is fetched: the folder asks for it, and a read waits for it rather
// than answering that it isn't there (the app would write a new one over what is coming). Reads
// and writes are coordinated with iCloud's own, and a conflict between two devices' versions is
// settled by keeping the current one: an app keeping its data here merges what it reads (the
// version set aside is still in the other device's own state, and comes back merged).

import Foundation

@MainActor
final class AppFolder {
    let url: URL
    /// What the folder is: "folder" (the player can find it) or "private".
    let kind: String
    let visible: Bool
    /// In the app's iCloud container (cloudFiles): shared by the player's devices.
    let synced: Bool
    var onChange: () -> Void = {}

    private var picture: [String] = []
    private var source: DispatchSourceFileSystemObject?
    private var pending = false

    init(url: URL, kind: String, visible: Bool, synced: Bool = false) {
        self.url = url
        self.kind = kind
        self.visible = visible
        self.synced = synced
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        if synced {
            settleConflicts()
            fetchPlaceholders()
        }
        picture = snapshot()
        watch()
    }

    // iCloud's placeholder for a file not yet on this device: ".name.icloud", for a plain name.
    nonisolated static func placeholderName(_ entry: String) -> String? {
        guard entry.hasPrefix("."), entry.hasSuffix(".icloud") else { return nil }
        let name = String(entry.dropFirst().dropLast(".icloud".count))
        return plain(name) ? name : nil
    }

    // Every file that is only a placeholder is asked for; the watcher sees each arrive.
    private func fetchPlaceholders() {
        for entry in (try? FileManager.default.contentsOfDirectory(atPath: url.path)) ?? [] {
            guard let name = AppFolder.placeholderName(entry) else { continue }
            try? FileManager.default.startDownloadingUbiquitousItem(at: url.appendingPathComponent(name))
        }
    }

    // Two devices' versions of one file: the current one kept, the others let go.
    private func settleConflicts() {
        for entry in entries() {
            let file = url.appendingPathComponent(entry.name)
            let conflicts = NSFileVersion.unresolvedConflictVersionsOfItem(at: file) ?? []
            guard !conflicts.isEmpty else { continue }
            for version in conflicts { version.isResolved = true }
            try? NSFileVersion.removeOtherVersionsOfItem(at: file)
        }
    }

    /*
      The files already on the device, moved into the iCloud folder the first time it is used,
      so nothing is left behind; a name another device already put there is left where it is
      (the app merges what it reads there with its own state). Off the main thread: iCloud may
      take a while.
    */
    nonisolated static func moveIn(from local: URL, to cloud: URL) {
        try? FileManager.default.createDirectory(at: cloud, withIntermediateDirectories: true)
        let there = Set(((try? FileManager.default.contentsOfDirectory(atPath: cloud.path)) ?? []).map { placeholderName($0) ?? $0 })
        let keys: [URLResourceKey] = [.isRegularFileKey]
        for item in (try? FileManager.default.contentsOfDirectory(at: local, includingPropertiesForKeys: keys)) ?? [] {
            let name = item.lastPathComponent
            guard plain(name), !there.contains(name), (try? item.resourceValues(forKeys: Set(keys)))?.isRegularFile == true else { continue }
            try? FileManager.default.setUbiquitous(true, itemAt: item, destinationURL: cloud.appendingPathComponent(name, isDirectory: false))
        }
    }

    nonisolated static func coordinatedRead(_ file: URL) throws -> Data? {
        var result: Result<Data?, Error> = .success(nil)
        var failure: NSError?
        NSFileCoordinator(filePresenter: nil).coordinate(readingItemAt: file, options: [], error: &failure) { at in
            result = Result { FileManager.default.fileExists(atPath: at.path) ? try Data(contentsOf: at) : nil }
        }
        if let failure { throw failure }
        return try result.get()
    }

    nonisolated static func coordinated(_ file: URL, _ options: NSFileCoordinator.WritingOptions, _ work: (URL) throws -> Void) throws {
        var thrown: Error?
        var failure: NSError?
        NSFileCoordinator(filePresenter: nil).coordinate(writingItemAt: file, options: options, error: &failure) { at in
            do { try work(at) } catch { thrown = error }
        }
        if let failure { throw failure }
        if let thrown { throw thrown }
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

    func read(_ name: String) async throws -> Data? {
        let file = try file("files.read", name)
        if synced {
            // Only iCloud's placeholder: fetched, and waited for (15 s), never answered as missing.
            let placeholder = url.appendingPathComponent(".\(name).icloud")
            if !FileManager.default.fileExists(atPath: file.path), FileManager.default.fileExists(atPath: placeholder.path) {
                try? FileManager.default.startDownloadingUbiquitousItem(at: file)
                for _ in 0..<60 where !FileManager.default.fileExists(atPath: file.path) {
                    try await Task.sleep(nanoseconds: 250_000_000)
                }
                guard FileManager.default.fileExists(atPath: file.path) else {
                    throw BridgeError(message: "files.read: \"\(name)\" is still coming from iCloud")
                }
            }
            return try await Task.detached { try AppFolder.coordinatedRead(file) }.value
        }
        guard FileManager.default.fileExists(atPath: file.path) else { return nil }
        return try Data(contentsOf: file)
    }

    func write(_ name: String, _ data: Data) throws {
        let file = try file("files.write", name)
        // .atomic writes beside the file and renames, so a reader sees the old file or the new.
        if synced { try AppFolder.coordinated(file, .forReplacing) { try data.write(to: $0, options: .atomic) } }
        else { try data.write(to: file, options: .atomic) }
        picture = snapshot()
    }

    func remove(_ name: String) throws {
        let file = try file("files.remove", name)
        if FileManager.default.fileExists(atPath: file.path) {
            if synced { try AppFolder.coordinated(file, .forDeleting) { try FileManager.default.removeItem(at: $0) } }
            else { try FileManager.default.removeItem(at: file) }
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

    // A folder nobody holds stops watching: its source holds itself, and a file descriptor with it.
    deinit { source?.cancel() }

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
                        // From iCloud: what arrived as a placeholder is asked for, and two
                        // devices' versions settled, before the change is looked at.
                        if self.synced {
                            self.settleConflicts()
                            self.fetchPlaceholders()
                        }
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
