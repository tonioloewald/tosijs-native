# tvOS, visionOS, Android XR and Quest: what the contract must not assume

Desk research, plus compile probes against the tvOS, visionOS and watchOS 26.5 SDKs (the
SDKs are installed; the simulator runtimes are not, so nothing ran on those platforms).

## Findings that change the plan

1. **A capabilities commit made the JS half need a browser, and a bare engine caught it.**
   VERIFIED: the bundle was run in a bare `JSContext`, which is all tvOS offers. It needed
   `URL` (the link rule), `setInterval` (the heartbeat), `btoa` (share) and `TextEncoder`.
   Fixed the same day: `src/headless.test.ts` now runs the contract in a context holding
   the language and `setTimeout` only. `jsc-host.swift` here is the JavaScriptCore host used.
2. **tvOS has no web view, and JavaScriptCore can run the game's logic.** VERIFIED: the tvOS
   SDK has no `WebKit.framework`. A bare context has `Promise`, `WebAssembly`, `Intl` and
   typed arrays, and none of `document`, timers, `fetch`, `URL`, `TextEncoder`, `btoa`,
   `localStorage`. It rejects ES module syntax, so a host needs a classic-script bundle.
3. **The Swift shell compiles and links for visionOS unchanged, with swiftc alone.**
   VERIFIED for the simulator and device triples. Not verified: assembling or running it.
   `visionos-main.swift` here is a SwiftUI variant with an immersive space beside the web view.
4. **WebXR in a WKWebView app is coming.** DOC: "WebXR is Safari only on visionOS" (Apple,
   2024), and a WebKit trunk commit of 2026-11-17 allows it outside Safari. Detect it with
   `navigator.xr.isSessionSupported`; do not build for it.
5. **The iOS build running on a Mac gets a reduced WebKit.** VERIFIED: in the Mac Catalyst
   variant, `navigator.gpu`, `navigator.mediaDevices` and the Fullscreen API are missing;
   the AppKit web view has all three. Keep the AppKit shell for the Mac.
6. **In an AppKit or UIKit web view the Fullscreen API is off unless the shell sets
   `isElementFullscreenEnabled`.** VERIFIED on macOS. The Swift shell now sets it.

## Per platform

| | visionOS | tvOS | Android XR | Quest (Horizon OS) |
|---|---|---|---|---|
| web view | yes | **no** | yes, as a 2D panel | yes, preinstalled |
| pointer | pinch gives pointer events: coarse, no hover, two touches | **none**: remote and focus | pinch is a tap | hands and controllers mapped to touch |
| local saves | yes | 1 MB of defaults, the rest purgeable | yes | yes |
| cloud saves | iCloud key-value store | key-value store or CloudKit **only** | Auto Backup, no live sync | no Google backup |
| purchases | StoreKit 2, **needs a scene**: `purchase(confirmIn:)` | StoreKit 2 | Play Billing | **Meta's own billing** |
| share sheet | yes | **no** | yes | undocumented |
| open a link | yes | no browser | yes | yes |
| notifications | yes | **badge only**: title and body are unavailable | yes | Meta's own for push |
| background grace | yes | yes | yes | yes |
| camera | persona or Continuity only | no | a virtual avatar camera | reviewed or prohibited |

VERIFIED by compile for visionOS and tvOS; DOC or ASSUMED for the Android family.

Other facts worth keeping:

- visionOS: "Don't assume that background apps are hidden": a background app's window
  stays visible, dimmed. Controller events arrive only while the app is looked at.
- visionOS has no plain `purchase()`: a purchase is started from a scene or view controller.
- tvOS storage: the process is terminated at 1 MB of `UserDefaults`; the key-value store
  holds 1 MB, 1024 keys, and keys of 64 bytes (the smaller of two documented limits).
- An iPad app runs on Vision Pro as a compatible app with no work, and without XR.
- Quest has no Google Mobile Services: billing, push and location all differ, and a build
  that requests a prohibited permission fails upload.

## Constraints on the contract

- What an install can do is decided at run time by the shell, not from the target's name:
  one iOS binary runs on iPhone, Vision Pro and Mac, and one APK on phones and Android XR.
- Games branch on `can()`, never on `target`.
- The JS half uses the language and a short written list of host globals, and the suite
  passes with exactly that list (now: `setTimeout`; timers for the heartbeat if present).
- `pause` means "the player is no longer using the app", not "the page is hidden".
- Saves fit the iCloud key-value store, with room kept for the shell's own records.
- A host may have no durable local storage: `store.*` must not imply a local file.
- A purchase is started from a window: the Swift bridge must know its web view's scene.
- Billing is per store, behind product ids only; notification text may never be shown.
- XR is a capability to detect, not a target to build for.

## Only the owner can do

Install the visionOS and tvOS simulator runtimes (Xcode, Settings, Components) so the
visionOS build can run. Then on visionOS: whether `visibilitychange` fires when looking
away, the idle timer, the Gamepad API, and `navigator.xr.isSessionSupported`.
