# Cloud saves: iCloud's key-value store, mirrored over the local file

Measured on macOS 26.5 and the iOS 26.5 Simulator. `icloud/` has the probe; the store
itself is now `shells/swift/Sources/TosijsNativeCore/SaveStore.swift`, with its tests.

## What the key-value store does (VERIFIED)

| build | launches | set then get | after a relaunch | `synchronize()` |
|---|---|---|---|---|
| iOS Simulator, ad hoc, no entitlement | yes | **nil**: the store is inert | nil | false |
| iOS Simulator, entitlement as a `__TEXT,__entitlements` section, no account | yes | works | kept, even across uninstall | true |
| iOS Simulator, `codesign --entitlements`, ad hoc | **no**: refused at launch | | | |
| macOS, ad hoc, no entitlement | yes | nil | nil | false |
| macOS, ad hoc, entitlement in the signature | **no**: killed at launch | | | |

So `synchronize()` returning false is how "no entitlement" is detected, a Simulator build
takes its entitlement from a section of the binary, and a restricted entitlement with no
provisioning profile stops the app launching anywhere else.

## Limits (VERIFIED against the real store)

- 1 MB for all values, 1024 keys, keys of at most 128 UTF-16 units (older documentation
  says 64 bytes; the contract uses 64).
- **Overflow is silent.** The write returns, `synchronize()` is still true, the old value
  survives, and a quota notification names the key later. So every push is read back.
- **An over-long key terminates the app** with an Objective-C exception Swift cannot catch.
- **A removed key keeps counting against the 1024** until the removal has synced.
- **A String with any non-ASCII character is charged as UTF-16.** Values go in as `Data`.

## The store

The local file is what reads come from. `set` and `remove` write the file, then mirror the
key. A three-way merge per key (local, cloud, and the last value both agreed on, kept in a
sidecar file) runs at launch, on resume and on every cloud notification: a cloud-only change
is taken and reported, a local-only change is pushed, and when both changed the newer save
wins (a change beats a removal). An account change drops the agreed values, so signing out
never deletes local saves. `durability` is `reinstall` only while the cloud works, an account
is signed in and nothing is waiting to be mirrored. 16 tests, and 11 deliberate breakages of
the store each fail at least one.

## What real sync requires (DOC)

The `com.apple.developer.ubiquity-kvstore-identifier` entitlement, the iCloud capability on
the App ID, and a provisioning profile for every kind of build, the Mac direct download
included (Apple's capability table allows it for Developer ID; its class page says App Store
only; untested). An iOS app and a Mac app share a store by using the same identifier. The
store exists on tvOS and visionOS.

## Not verified by anyone

Real sync between two devices, `durability: reinstall` with the real store, and a real
change arriving from the server. All need an iCloud sign-in.

## Only the owner can do

1. Sign two Simulators in to one Apple account and run `icloud/owner-sync-test.sh <udid-a>
   <udid-b>` (written, never run): B should print the change A made.
2. Enable iCloud key-value storage on the real App IDs and make the profiles; then check a
   Developer ID build launches and syncs.
