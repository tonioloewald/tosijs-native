# Windows, Linux and Steam: what the Tauri desktop shell can and cannot do

Desk research and source reading (tauri 2.12.7, wry 0.57.3, tao 0.37.3). Nothing here was
run in WebView2 or on a Steam Deck.

## Findings that change the plan

1. **The Linux Tauri shell cannot start inside either Steam Linux Runtime.** VERIFIED: the
   Platform package manifests of runtime 3 "sniper" (663 packages) and runtime 4 (527) have
   no WebKit or JavaScriptCore package at all; runtime 4 has no GTK. Steam Deck therefore
   needs bundled WebKitGTK, the Windows build under Proton, or Electron. Spike 1 must decide.
2. **wry grants the page the camera and microphone on WKWebView when no handler is set.**
   DOC: `wry/src/wkwebview/class/wry_web_view_ui_delegate.rs:172` answers `Grant`.
   `tauri::Builder::on_permission_request` closes it, and the shell now denies there.
3. **`visibilitychange` cannot be the source of pause and resume on Windows.** DOC: wry skips
   `SIZE_MINIMIZED` and only calls `SetIsVisible` from `set_visible`; Microsoft says a child
   WebView2 gets no window messages when its top window is minimised. The shell must send
   pause and resume itself there.
4. **Cmd+Q on macOS and an OS shutdown on Windows skip `CloseRequested` and `ExitRequested`.**
   DOC: muda's Quit is `terminate:`, and tao handles only `applicationWillTerminate`. A grace
   period on quit needs our own Quit menu item, and nothing holds a shutdown.
5. **A Developer ID Mac build may use the iCloud key-value store, but not In-App Purchase or
   Game Center.** VERIFIED from Apple's supported-capabilities table for macOS.

## Per capability

| capability | macOS (Tauri) | Windows | Linux | Steam Deck |
|---|---|---|---|---|
| keep awake | `keepawake` 0.6.1 (IOPMAssertion) | `keepawake` (`SetThreadExecutionState`, bound to the calling thread) | `keepawake` (ScreenSaver D-Bus service and logind; fails where the session has neither) | none known |
| open a link | `open` 5 / `tauri-plugin-opener` from Rust | the same | the same (`xdg-open`) | the Steam overlay's web page |
| share | `NSSharingServicePicker` through objc2 | `IDataTransferManagerInterop`, no package identity needed | **none**: no share portal exists (VERIFIED against the 34 portal interfaces) | none |
| notify at a time | `UNUserNotificationCenter` | `ScheduledToastNotification`, own code | **nothing fires after the app exits** | none |
| pause and resume | from the shell (window state) | from the shell | from the shell | focus only |
| sleep and wake | `NSWorkspace` notifications | `PowerRegisterSuspendResumeNotification` | logind `PrepareForSleep` | a wake callback only, and nothing before suspend |
| a grace period on close | `CloseRequested`, plus our own Quit item | `CloseRequested` (not on shutdown) | `CloseRequested` | as Linux |
| web permissions | the hook, plus Info.plist strings (no geolocation gate in wry) | the hook (WebView2 remembers decisions: deny from the first run) | the hook; camera and microphone are off unless `enable-media-stream` is set | as Linux |
| cloud saves | iCloud key-value store, with a provisioning profile | none | none | Steam Auto-Cloud with no code: `app_data_dir()` is already one of its roots |
| purchases | none (no IAP for Developer ID) | none (the Microsoft Store needs MSIX) | none | Steam: a paid app, a demo plus the full app, or DLC |

Other facts worth keeping:

- A synchronous Tauri command runs on the main thread, so a `keepawake` guard made and
  dropped inside `bridge` stays on one thread, which is what Windows needs.
- `window.open` and `target=_blank` do nothing by default in all three web views, but a plain
  link without `target` **replaces the app in its own window** unless `on_navigation` refuses
  it. The shell now refuses everything but its own origin.
- Tauri refuses `invoke` from a remote origin unless a capability lists it under `remote`,
  and every call carries a per-run key injected into the main frame only.
- Steam purchases can only answer `pending`: the overlay opens, and ownership arrives later
  as an `owned` event. A closed overlay cannot be told from a cancelled purchase.
- Steam Cloud syncs at launch, at exit and on suspend, with no "sync now" and no conflict
  callback. The contract can promise `reinstall`, not merging.

## Constraints on the contract

- `share`, scheduled notifications and background work each need an `unavailable` answer.
- Pause and resume must be able to come from the shell, deduplicated against the web view.
- There is no dependable "about to sleep", so saves stay write-through; never a flush at close.
- Keep awake is a request that can fail, and reports the real state.
- The link allowlist is checked natively, and the result cannot confirm a browser opened.
- Steam code must sit behind a cargo feature that another shell could use.

## Only the owner can check

On Windows: whether `visibilitychange` fires on minimise, and whether `navigator.share` and
`navigator.wakeLock` exist in WebView2. On Steam: the SDK agreement, Auto-Cloud roots, and
which web view runs on a Deck at all.
