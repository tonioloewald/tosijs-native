# Files: an app folder (iCloud Drive on Apple), dialogs, and moving bytes

Measured on macOS 26.5 and the iPad mini Simulator (iOS 26.5), for board #3741. The code is
in `files/` (a WKWebView app with `files.*` bridge methods, pickers, downloads and an asset
shim).

**Do not run `./run.sh mac probe` casually.** On a Mac that is signed in to iCloud, the
unentitled, non-sandboxed build got an iCloud container just by asking, and asking created
it (see finding 1).

## Findings that change the plan

1. **An unentitled, non-sandboxed Mac app gets an iCloud Drive container, and the call that
   asks creates it.** VERIFIED: `url(forUbiquityContainerIdentifier:)` returned
   `~/Library/Mobile Documents/iCloud~<id>` after 4.2 s on its first call. In the Simulator
   (no account) and in a sandboxed Mac build it returns `nil`; with iCloud entitlements and
   no provisioning profile the app is killed at launch. So on a direct Mac build `nil` is
   not the signal: decide from the build's config, and never make the call in a build that
   does not want iCloud. Not verified: whether that folder really syncs.
2. **The bridge has no binary path, and base64 costs about five times the payload in
   memory.** VERIFIED: through the message handler a `Uint8Array` arrives as a dictionary
   of numbers and a `Blob` as null. A `fetch` to the custom scheme costs about one copy.
   The scheme handler does receive a PUT or POST body (`httpBody`) for typed arrays and
   strings, but a `Blob` or `FormData` body **arrives empty, silently**.
3. **Nothing can serve bundled files at `https:` URLs, except a shim in the page.**
   VERIFIED: a scheme handler for `https` throws, service workers are unavailable under a
   custom scheme, and content-rule redirects do nothing. A user script that wraps `fetch`,
   XHR, `src`/`href` and adds an import map made every load work offline, except a worker's
   own `fetch`. Relative URLs need none of it.
4. **`<input type=file>` and downloads need a delegate on macOS.** VERIFIED: with no
   `WKUIDelegate` a file input cancels at once on macOS (iOS shows its own picker), and an
   `<a download>` does nothing on either platform without a download delegate. With one, a
   13 MB blob lands on disk in 8 ms with almost no extra memory: the cheapest write there is.

## What works (VERIFIED)

- `files.list/read/write/remove` on a plain folder, with `NSFileCoordinator`, in the
  Simulator and on macOS. Names are one path component: `../x`, `a/b`, `""` and `.hidden`
  are refused.
- On iOS, with `UIFileSharingEnabled` and `LSSupportsOpeningDocumentsInPlace`, the app's
  Documents folder shows in the Files app under "On My iPad", named after the app. Without
  the two keys it does not. An uninstall deletes it.
- A change made by another process is noticed. `NSFilePresenter` names stale temporary
  files, so the event should carry no names: debounce, then list again.
- Save, open and folder dialogs present from a bridge call on both platforms. A
  security-scoped bookmark made in one launch resolved in the next (macOS, not sandboxed).
- 13 MB each way: base64 through the bridge 11 to 16 ms, `fetch` on the scheme 5 to 10 ms.
  Time is never the problem; memory is (400 MB as base64 took 2 GB in the app process).

## What the iCloud folder requires (DOC)

Entitlements for the container (`iCloud.<bundle id>`) with the `CloudDocuments` service, an
`NSUbiquitousContainers` entry in Info.plist that makes the folder public, and a
provisioning profile per kind of build: iOS development, App Store, Mac App Store and
Developer ID. Files go in the container's `Documents`, coordinated, and a file may be listed
before it is downloaded.

## Recommended contract

| method | args | result |
|---|---|---|
| `files.info` | `{}` | `{ kind: 'icloud' \| 'folder' \| 'private', visible, synced }` |
| `files.list` | `{}` | `{ files: [{ name, size, modified, downloaded }] }` |
| `files.read` | `{ name }` | `{ base64 }` |
| `files.write` | `{ name, base64 }` | `{ size }`, replacing atomically |
| `files.remove` | `{ name }` | `{}` |
| event `files.changed` | `{}` | list again |

A JS bridge may also offer byte methods (a `fetch` on its scheme) that `createNative` prefers
over base64. Opening a file the player picks is a hidden `<input type=file>` everywhere, so
picked bytes never cross the bridge. Saving elsewhere is a save dialog, or a download on the
web. Promise everywhere: one path component per name, atomic replace, last writer wins.
Do not promise: sync timing, a visible folder, survival of a reinstall on the fallback,
subfolders, or anything on tvOS.

| target | the app's folder |
|---|---|
| iOS, Mac App Store | the iCloud container's Documents when entitled and signed in; else the app's Documents (visible on iOS with the two keys) |
| Mac direct | `~/Documents/<App name>/` (the first write raises the Documents consent prompt) |
| Android, web | a private store, not visible, plus export for what the player should hold |
| Tauri desktop | Documents |

## Only the owner can do

- Decide what to do with what this spike left on this Mac (finding 1): an empty
  `~/Library/Mobile Documents/iCloud~net~tosijs~spike~files`, in the iCloud account.
- Create the iCloud container and the four profiles, then on real devices: the folder in
  Files and Finder, sync between a Mac and an iPad, a file not yet downloaded, a conflict.
- Pick a file and a folder in each real picker, and a folder bookmark in a sandboxed build.
