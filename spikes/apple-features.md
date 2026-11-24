# Share, links, keep awake and notifications on iOS and macOS

Measured on the iPad Air Simulator (iOS 26.5) and macOS 26.5. `apple-features/` has the app
and, notably, an XCUITest that runs headless with no Xcode project and can tap system alerts.

## Findings

- **The bridge was open to any page the web view landed on, and a plain link was enough to
  land there.** VERIFIED: from `https://www.apple.com`, the message handler answered `info`.
  Fixed in the Swift shell: the web view cannot leave the app's origin, and the bridge
  answers only that origin's main frame.
- **Share on iPad needs a popover anchor or the app dies** (SIGABRT). Anchoring to the
  centre of the web view with no arrow works. `completionWithItemsHandler` reported every
  outcome tried with real taps. "Save Image" is hidden without the photo usage string.
- **macOS share**: the picker is created and shown, but nothing here could click it;
  `didChoose(nil)` is a dismissal, and a programmatic close calls nothing back.
- `navigator.share` exists and works with no native code on a custom-scheme page, files
  included, but needs a user gesture; the native method does not.
- **Links**: `window.open` returns null and `target=_blank` does nothing by default, but a
  plain `<a href>` navigates the whole web view. `javaScriptCanOpenWindowsAutomatically`
  defaults to false on iOS and true on macOS.
- **Keep awake**: `isIdleTimerDisabled` on iOS; on macOS `ProcessInfo.beginActivity(
  .idleDisplaySleepDisabled)` shows in `pmset -g assertions` and is gone on release.
- **Local notifications** need no Info.plist key and no entitlement. Provisional
  authorization is granted with no prompt, so scheduling, listing, cancelling and foreground
  delivery are testable headless. Scheduling without permission fails silently on iOS and
  throws on macOS. At most 64 pending. **A tap that launches the app arrives before any page
  script runs**, so it must be buffered natively.
- **`UNUserNotificationCenter.current()` crashes in an unbundled macOS binary**, which is
  what `bun run contract:swift` launches: notifications must answer `unavailable` there.
- tvOS: no visible notification (title and body are unavailable) and no share sheet.

## Only the owner can do

macOS notifications end to end (it prompts once), seeing the macOS share picker, and on a
real device: whether the web wake lock holds, haptics, and what share extensions report.
