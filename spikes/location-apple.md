# Location, the launch screen and orientation on Apple platforms

Measured in its own iPhone 17 and iPad Air simulators (iOS and iPadOS 26.5), with a
swiftc-built probe shaped like the Swift shell (a WKWebView on a custom scheme), and on this
Mac by reading status only. The probes, logs, screenshots and videos were in the session's
scratch folder (`spike-location-apple/`). VERIFIED is seen in the Simulator; VERIFIED (RB) is
the Simulator's RunningBoard or WebKit log recording a decision the Simulator then does not
enforce, so on a device it is assumed; DOC is Apple's documentation.

## Findings that decide the design

1. **Background location runs on "while using" permission**, started in front: 44 fixes in
   45 s with Preferences in front, no Always granted (VERIFIED). locationd holds a `Location
   subscription` assertion and RunningBoard kept the app `running-active` throughout
   (VERIFIED (RB)); without updates it was `running-suspended` 1.3 s after backgrounding.
2. **`allowsBackgroundLocationUpdates` is what keeps the app running.** On without a
   session: running, 19 of 19 fixes. A `CLBackgroundActivitySession` alone: assertions
   expired and the app was suspended at about 32 s (VERIFIED (RB)). It needs `location` in
   `UIBackgroundModes`; without it, setting it is a crash: `*** Assertion failure in
   -[CLLocationManager setAllowsBackgroundLocationUpdates:]` (VERIFIED; DOC calls it fatal).
3. **The page runs for each nudge, with the default scheduling policy.** WebKit let the
   WebContent process suspend 90 ms after backgrounding; each `evaluateJavaScript` started a
   foreground activity and resumed it (135 times in 45 s), the nudge completed in 1–3 ms,
   and the page's pull was answered (VERIFIED (RB)). There was never the refusal that broke
   the warm task wake (spikes/background-apple.md), because the app itself is never
   suspended while location runs. `.throttle` is not needed for location.
4. **Kept fixes arrive once**: with no pushes, the page took `53 fixes 2..54` on return, in
   order, no gaps (VERIFIED). A nudge before the page loaded failed harmlessly; the pull on
   load collected that fix.
5. **Creating a `CLBackgroundActivitySession` before permission raises the system prompt.**
   `requestLocation()` and `startUpdatingLocation()` with status not determined do not
   prompt (they fail with kCLErrorDomain 1 after 2 s); reading status never prompts
   (VERIFIED, after a simulator reboot each). So the shell checks status first.
6. **A storyboard compiled by ibtool is the iOS launch screen for every fit**; the
   `UILaunchScreen` dictionary shows an image only centred at its own size (VERIFIED).
7. **A WKWebView shows white from WebKit's first commit until the page paints** (about 1.6 s
   with the page held back), whatever its `backgroundColor` and `underPageBackgroundColor`.
   A native view of the launch screen's colour and image over the web view, removed when
   the page is ready, gave the launch screen, the overlay and the page with no white or
   black frame (VERIFIED, frame by frame).

## Location details

- Status mapping: not determined → prompt; while using or always → granted; denied or
  restricted → denied (VERIFIED). `accuracyAuthorization` reads full before authorization
  on iOS and reduced on macOS: not to be relied on then.
- Info.plist for while using plus background: `NSLocationWhenInUseUsageDescription` and
  `UIBackgroundModes` `location`; no Always key (VERIFIED). Without the usage string,
  `requestWhenInUseAuthorization` shows nothing.
- Approximate: `desiredAccuracy = kCLLocationAccuracyReduced` gave 4477 m and one fix in
  25 s at 20 m/s (VERIFIED). `NSLocationDefaultAccuracyReduced` only sets what the prompt
  offers first (`simctl privacy grant` bypasses it), and is not a macOS key (DOC).
- In the Simulator the status bar showed the location arrow, not the blue pill.
- A location prompt left on screen survived terminate, `privacy reset` and uninstall; only
  rebooting the simulator cleared it.

## macOS (status only; nothing requested)

- `authorizationStatus` read not determined, accuracy reduced, with and without the
  entitlement, ad hoc signed with the hardened runtime (VERIFIED).
- `NSLocationUsageDescription` is the macOS usage key (DOC); writing
  `NSLocationWhenInUseUsageDescription` too is harmless.
- `com.apple.security.personal-information.location` is needed with the sandbox or the
  hardened runtime (DOC). Whether a plain ad hoc build gets location needs the prompt, so
  the owner.

## The launch screen

- Storyboard: `launchScreen="YES"`, one UIImageView; center is centre constraints with a
  fixed width and height and `scaleAspectFit` (measured exactly 200 pt); contain pins the
  edges with `scaleAspectFit`; cover the same with `scaleAspectFill` and clipping. Compiled
  with `xcrun ibtool --compile App.app/LaunchScreen.storyboardc LaunchScreen.storyboard
  --target-device iphone --target-device ipad --minimum-deployment-target 17.0`, named by
  `UILaunchStoryboardName`. The image loose in the bundle (`@2x`, `@3x`), rasterised from an
  SVG by AppKit (VERIFIED).
- `simctl install` over the app showed each changed launch screen, five times running; the
  cache is `Library/SplashBoard/Snapshots/` in the app's data container. On a device: delete
  and reinstall (DOC, TN3118).
- Dark mode works with either, with a colour set and an image set that have a dark
  appearance (VERIFIED).
- From the iOS 27 SDK an upload must name a launch screen (ITMS-90870, DOC TN3208); the
  shells' empty `UILaunchScreen` already does.

## Orientation (iPad Air, iPadOS 26.5)

- A portrait-only iPad app stays portrait when the device turns, letterboxed; landscape-only
  launched upright gets a landscape scene, letterboxed (VERIFIED, rotated with a private
  BackBoardServices call from inside the simulator, for the spike only).
- `UIRequiresFullScreen` made no difference and is deprecated in iPadOS 26; from the iOS 27
  SDK it no longer opts out of resizing (DOC, TN3192: `UISceneSizeRestrictions`,
  `prefersInterfaceOrientationLocked`). Uploads warn that supporting every orientation will
  soon be required; not a documented rejection.

## Only a device or a person can say

Whether a device's page resumes for each nudge with the screen locked, and the blue pill;
the approximate prompt and "Allow Once" with background tracking; the Mac prompt; launch
screen caching on a device; iPad windowed mode.
