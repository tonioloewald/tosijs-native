# Purchases: StoreKit 2 with no Xcode project, tested with no person

Spike 3 (board #3581). Measured on the iOS 26.5 Simulator and macOS 26.5. `storekit/` has
the store code and the scripts.

## Answer

**Yes.** An app built with swiftc (iOS Simulator) or SwiftPM (macOS), with no Xcode project,
can buy, restore, still own after a relaunch, be cancelled, fail, go pending and be refunded
against a local `.storekit` file, with no App Store Connect and nobody tapping, from the
shell's own web view. 23 scenarios pass in the Simulator. **Swift is the shell for App Store
targets.**

## How

`SKTestSession(contentsOf:)` from StoreKitTest, created inside the debug app at launch. It
needs four things, each found by a failure:

1. StoreKitTest linked, in debug only (it exists only in Xcode and the Simulator runtime; a
   shipped binary that links it will not start).
2. On iOS, XCTest loadable (`DYLD_FRAMEWORK_PATH` at launch), or the app aborts.
3. The app "installed for development": `get-task-allow`, which in the Simulator must be in
   the binary's `__TEXT,__entitlements` section, not the signature.
4. A bundle id, so macOS needs the `.app` wrapper, not the bare SwiftPM binary.

`disableDialogs = true` removes the need for a person. With dialogs on, the payment sheet
appears and waits.

## What each outcome looks like in StoreKit 2 (VERIFIED)

| outcome | surfaces as | bridge |
|---|---|---|
| bought | `.success(.verified)` | `purchased` |
| cancelled | `PurchaseResult.userCancelled`, not a throw | `cancelled` |
| Ask to Buy | `PurchaseResult.pending` | `pending` |
| approved later | `Transaction.updates`, about 0.6 s on | the `owned` event |
| refunded | `Transaction.updates` with a revocation date | the `owned` event |
| failed | `purchase()` throws | `failed` |

## Surprises

- **`currentEntitlements` lags a purchase by about a second**: a query straight after
  `purchase()` says "not owned". The store waits until StoreKit agrees before it answers.
- Clearing a simulated error with `nil` breaks every later purchase; only a full reset clears it.
- `SKTestSession` never reports failure: with a requirement missing it succeeds and does nothing.
- **Outside the local store, `AppStore.sync()` raises a system sign-in dialog** that outlives
  the app. The shell must only restore when StoreKit is serving its own products.
- On macOS, `Transaction.updates` did not reach an app that was not active, and the local
  test store was unsteady (spurious failures straight after another run).
- `purchase(confirmIn:)` needs a scene on iOS 17+ and visionOS (which has no plain
  `purchase()`), and a window on macOS 15.2+.

## Tauri (DOC)

There is no official purchase plugin. A community one exists (pre-1.0, one maintainer), and
a Tauri iOS plugin is Swift anyway. Through Tauri the same work is a third-party dependency
plus our own Swift for the test rig.

## On-device verification

Enough for a paid unlock in a game with no server: StoreKit checks the App Store's signature
on the device, and `currentEntitlements` yields only what the system holds for the account.
What it cannot stop is a patched binary, which a server would not stop either, since the
content is already in the bundle.

## Only the owner can do

A real-store proof: an app record and one non-consumable in App Store Connect, the Paid Apps
agreement, a signed build on a device, and a sandbox Apple Account. It checks what the local
store cannot: the real payment sheet, real Ask to Buy, and how long the lag really is.
