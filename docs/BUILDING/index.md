<!--{ "pin": "top", "order": 2, "description": "tosijs-native build makes an app's iOS, macOS and Android apps from its config and web build, and never edits either." }-->

# Building an app

`tosijs-native build` makes an app's native shells from its config. The app is a folder
holding `tosijs-native.config.ts` and a web build; the command wraps what is there and
never edits it.

**Status (2026-11-30, board #4247, #4435):** it builds for iOS, macOS and Android. Every build it
makes has run in the Simulator, in the emulator or on this Mac, and the Android builds of the
examples install and open on a Samsung Galaxy A17 (with the debug key), and the iOS device
builds on an iPhone 14 Pro and 17 Pro Max (with a team development profile), 2026-12-03.
On those phones the owner saw Notes' own icon and name on the iPhone, and the Material look
on the A17 and Glass on the iPhones, in light and dark.
For the App Store, `upload` sends an iOS store build to App Store Connect (below): the first,
a closed-source app's, passed App Store Connect's checks on upload on 2026-12-05 (with an API
key). For Google Play, it sends an Android bundle to a testing track through Play's API. The package is on npm (`bun add tosijs-native`). While
working on tosijs-native itself, link it into an app (`bun link` in this repo, then
`bun link tosijs-native` in the app) rather than installing it from a folder: a `file:`
dependency is a copy, and the command refuses to build from a stale one.

## The shortest app

```typescript
// tosijs-native.config.ts
import { defineConfig } from 'tosijs-native'

export default defineConfig({
  appId: 'net.example.notes',
  name: 'Notes Example',
  shortName: 'Notes',
  products: [],
  achievements: [],
  targets: ['web', 'ios', 'mac-direct', 'android'],
  capabilities: { files: true, share: true },
  icon: { square: 'icon.svg', background: '#1d3557' },
})
```

```bash
bun build.ts                        # your own web build, into dist/ (whatever builds it)
bunx tosijs-native doctor           # what this machine is missing, for the config's targets
bunx tosijs-native build            # every target the config lists that can be made here
bunx tosijs-native build --target ios
bunx tosijs-native run --target ios # build, install and open it in the Simulator
```

`examples/notes` is this app, whole. `examples/feed` checks a site every 15 minutes in the
background and notifies on a change, `examples/radio` plays on in the background with
the system's media controls, `examples/trail` records a route, in the background too, and
`examples/catalog` shows the package's native controls, `tosijs-native/controls` (below).
The config's fields are documented in [`src/config.tjs`](https://github.com/tonioloewald/tosijs-native/blob/main/src/config.tjs) (the Config page
on the site), and typed in the package's `index.d.ts`.

The examples are built with tosijs and tosijs-ui, and look native where they run:
Material on Android, Glass on iOS and macOS, chosen from `native.target`. Both the look and the
native controls are part of the package, for any app built with tosijs and tosijs-ui:

```typescript
import { applyLook, startApp, card } from 'tosijs-native/look'
import { tosiTabBar, tosiNavStack, tosiPage, row, openCover } from 'tosijs-native/controls'
```

They leave tosijs, tosijs-ui and this package's API to the app (peer dependencies), so an app holds
one copy of each whatever imports it. The examples import them the same way, through the package.

`tosijs-native/look` puts each platform's look on the page (an app passes its icon's colour as the
accent); on the web, `?look=glass` or `?look=material` previews another platform's look in a
browser. `tosijs-native/controls` holds native controls written as tosijs-ui components, also offered
to it (tosijs-ui #4684). If tosijs-ui adopts them, `tosijs-native/controls` stays the import path and
becomes a re-export of tosijs-ui's, never a second copy, until a later minor version drops it
(`settingsPage` stays here: it is drawn from this package's settings schema): a page with its top bar, a stack of pages pushed and popped as each
platform does it (iOS's edge swipe, Material's shared axis; every push a history entry, so
Android's Back goes back a page), a bottom tab bar, list rows for tosijs's virtual lists, with swipe
actions that VoiceOver, TalkBack and the keyboard reach through the row's Actions button, and covers
(`openCover`): what shows over everything as a step in history, so Back closes it. Each follows the
platform its look is drawn for, read from `--tosi-nav-style`. A stack can show several pages side by
side (`columns`), as iPadOS's split view, the Mac's sidebar and Material's list-detail layout do: as
many as the width fits, so the same stack pushes on a phone held upright and keeps its list beside
the detail sideways, on an iPad or in a wide window. The catalog's Lists tab shows three.

Push a page from a tap's handler (or soon after one). Chromium skips, for Back, history entries a
page made without a tap (its history intervention, against pages that trap Back), so on Android a
page pushed by a timer alone (when a fetch comes back, say, with no tap behind it) is passed over by
Back. Each control's page on the site (Native controls) says the rest: the `uncover` event, what
`push(page, { from })` does, the tab bar's children (`name`, `label`, `icon`, `action`) and `change`,
and what a reload or Forward does to covers.

An app's own scripts (one that builds the app and launches it on a device or in the Simulator to
check it, say) get the helpers this package's commands use from `tosijs-native/build`: `loadApp`,
`buildIosApp`, `buildKotlinApk`, `launch`, `adb`, `adbPath`, and `emulatorTarget()`, the Android
device a script that changes things may use (the one `ANDROID_SERIAL` names, else an emulator,
never a phone unless it is named). For the Simulator there are `simulatorTarget()` (the one
`SIMULATOR` or `SIMULATOR_UDID` names, booted if it isn't, and shut down by its `close()` only then),
`simctl`, `cues()` (a debug build launched, and each cue its page makes until `done`), `silentPush()`
(a background run), and `askLibrary()` (something asked for by name, as Siri asks). A page makes a cue
with `nativeBridge().call('debug.cue', { cue: 'ok it plays' })`, which only a debug build takes, and
reads what `cues()` asked it to try from `debug.mode`'s `try`. A debug Simulator
build sells from a test store: `buildIosApp`'s `testStore` gives it prices, a country and a language
(`{ prices: { pro_yearly: '14.99' }, storefront: 'FIN', locale: 'fi_FI' }`), which you type, so they are
for a check or App Review's screenshot and not the store's own pictures. The store starts only in an app
launched by `cues()` with `testStore: true`, where it buys with nobody there (and `debug.mode` says it is a
contract run). It is TypeScript that runs under Bun only, and its shape may
still change in a minor version before 1.0. The report a contract run hands back (`debug.report`) is
still this package's alone (Not built yet, below).

## What it makes

Builds go to `native/` beside the config. The folder ignores itself in git.

| target | made by | what you get | signed with |
|---|---|---|---|
| `ios` | the Swift shell | `native/ios-simulator/<Name>.app` | ad hoc, for the Simulator |
| `ios --device` | the Swift shell | `native/ios/<Name>.app` | the identity and profile you name, or nothing |
| `ios --store` | the Swift shell | `native/ios-store/<Name>.xcarchive`, for App Store Connect | ad hoc; Xcode signs it for the store as `upload` sends it |
| `mac`, `mac-direct` | the Swift shell | `native/mac/<Name>.app` | ad hoc: it runs on this Mac |
| `android` | the Kotlin shell | `native/android/<Name>-<version>.apk`, and the `.aab` beside it when a keystore signs it (a store refuses one signed with the debug key) | the keystore you name, or the debug key |
| `web` | nothing | the web build is the app | |
| `windows`, `linux`, `steam` | not yet | `build` skips them and says so | |

`native/work/` holds intermediates: the staged web build, the icons, compiler caches. It
can be deleted at any time. The package's own folder is only read, so it builds the same
from `node_modules`.

A build compiles the shell for the app. From an empty `native/`, on the Mac this was
measured on and with the compilers already warm: iOS 6 s, the Mac app 7 s, Android 5 s. The
first build after a restart is slower (the Mac app took 15 s, all three targets 25 s).

## The config decides what the app may do

The command writes the config into the app as a file the page cannot change, and builds
the app with only what the config declares:

- **Apple:** a usage string for each declared device permission and no others (location's
  "while using" reason, and the `location` background mode only for `background: true`),
  the iCloud entitlement only with `cloudSaves`, the Files-app keys only with `files: true`
  (on the Mac, the reason macOS shows when the app first opens its folder in Documents; none
  for `files: 'private'`, the app's own data, which nothing shows), and
  only with `settings` a Settings bundle (the app's page in the iOS Settings app, made from
  the settings schema, one specifier per setting) and the Mac's Settings… menu item. On
  iOS the location code is compiled only with `location`, and the camera and microphone's
  only with one of them: App Store Connect reads the binary, and asks a reason of an app
  that can request them, even one that never does. `takePhoto` is the camera's usage string and
  none of its code. Each of the config's `languages` is a folder, `<language>.lproj`, holding
  what that language is shown when a permission is asked for, and the first is the app's own
  (`CFBundleDevelopmentRegion`): App Store Connect takes the languages on the app's page from
  them. Without `camera` or `takePhoto`, a file input is
  opened as it is written only when every kind in its `accept` is one iOS has no camera for
  (documents, text, sound by its exact type…). Any other (no `accept`, images, video, `audio/*`,
  an extension iOS has no type for) is opened to take any file instead, from Files, where images
  can still be picked: Take Photo kills an app with no camera usage string (WebKit bug 236981).
  With one of those and no `microphone`, pictures are offered and films are not. With `appLinks`, the Associated
  Domains entitlement (`applinks:<domain>` for each declared domain) in iOS device, store and
  debug Simulator builds; the site serves `appSiteAssociation(config, team)` at
  `/.well-known/apple-app-site-association`. Not on the Mac, where the entitlement needs a
  provisioning profile this build does not have. On Android, a verified intent filter
  (`android:autoVerify`) on the main activity for the domains and paths; the site serves
  `assetLinks(config, fingerprints)` at `/.well-known/assetlinks.json`, with the fingerprint of
  the key that signs the app (Play's app signing key, from Play Console's App signing page, for
  an app from Google Play).
- **Android:** Play's review library only with `reviews`; Google Play Billing only with `products`, and with it two
  permissions, `com.android.vending.BILLING` and `ACCESS_NETWORK_STATE` (never the internet for it, and nothing in it
  reports to Google); a manifest permission only for a declared capability (an app that declares
  none has no permissions at all, not even the internet, which comes with `network`;
  location's fine permission only when it is not `approximate`, and its foreground service
  only for `background: true`), backup only with `cloudSaves`, and the gear on App info
  ("Additional settings in the app", an activity alias for `APPLICATION_PREFERENCES`) only
  with `settings`.
- **Every shell:** the bridge refuses the methods of an undeclared capability, and the
  page can load data only from the app itself and the addresses `network` lists.

`bun run examples` checks this from both sides for each example: inside a debug shell the
example's page asks for what it did not declare and must be refused, and the release build
is read back (its id, name, version, permissions, background modes, orientation and launch
screen, and on iOS which permission requests are in its binary and its store build).
`bun run examples trail ios` runs one example on one target.

## How it looks before the page

`orientation` (`'portrait'`, `'landscape'` or `'any'`) becomes the Info.plist's supported
orientations for iPhone and iPad, and Android's `screenOrientation` (`userPortrait`,
`userLandscape`: they keep to the player's rotation lock). `{ phone, tablet }` holds them apart,
each side left out `'any'`: `{ phone: 'portrait', tablet: 'any' }` keeps an iPhone upright and
lets an iPad turn. The phone's goes to Android too, whose manifest can't tell a tablet apart. On
an iPad, an app whose tablet orientation is locked runs full screen, without multitasking
(`UIRequiresFullScreen`: App Store Connect refuses an iPad app that multitasks in fewer than four
orientations); Android 16 ignores the setting on screens 600 dp and wider for apps that are not
games.

`launch` (say nothing, and it is the app's icon and name) is drawn twice, so it looks like one
screen (CAPABILITIES.md, decision 13): as the
system's launch screen (an iOS storyboard compiled with `ibtool`; Android's theme, which
from Android 12 can show only the colour and the icon), and as the shell's own view over the web view
until the page calls `native.ready()`, or three seconds after it loaded. The image, SVG or
PNG, is drawn at each size the platforms need by `bin/raster.swift` (AppKit), so building
an app with a launch image needs a Mac, as the iOS and Mac builds do anyway.

## Signing

The command uses only what it is told, and never looks in a keychain.

- **iOS device:** `--device --identity "<name>" --profile <file> --team <id>` (or
  `APPLE_SIGNING_IDENTITY`, `APPLE_PROVISIONING_PROFILE`, `APPLE_TEAM_ID`). Without all
  three the app is built unsigned and will not install. The app's `application-identifier`
  takes its prefix from the profile, which is not always the team's id: Xcode's team wildcard
  profile (`iOS Team Provisioning Profile: *`, which covers every registered device and any
  bundle id) can carry an older one. The build refuses such a profile, because a store build
  is always under the team's prefix and a phone will not install over an app whose
  application-identifier differs: the TestFlight build downloads, fails to install, and leaves
  the old one until the app and its data are deleted. Sign with the app's own profile under the
  team's prefix (Xcode makes `iOS Team Provisioning Profile: <bundle id>` once the App ID is
  registered), or add `--legacy-prefix` for an app that will never come from a store. An app
  that declares `appLinks` needs a profile that grants Associated Domains (turned on for the
  App ID); the build refuses one that does not, which a phone would refuse to install. With two certificates of the same name in the keychain,
  give the identity as its SHA-1 (`security find-identity -v -p codesigning`). Install with
  `xcrun devicectl device install app --device <id> <Name>.app`; `run` opens the Simulator
  only.
- **Android:** `--keystore <file> --key-alias <alias>`, with the passwords in
  `TOSIJS_KEYSTORE_PASSWORD` and `TOSIJS_KEY_PASSWORD`. Without them the release build is
  signed with the debug key: it installs on a test device, and a store refuses it.
- **macOS:** ad hoc. Developer ID signing and notarisation are done for the hello app by
  `bun run release` in this repo, with the entitlements written beside the `.app`
  (`<Name>.entitlements`: a hardened runtime needs one for each declared device
  permission). A signing step in this command is still to come.

An app that declares `cloudFiles` needs iCloud in its profile too: the container
`iCloud.<app id>`. Unlike Associated Domains, signing cannot make it: the account holder makes
the container once (developer.apple.com, Certificates, Identifiers & Profiles: Identifiers,
iCloud Containers) and turns on iCloud for the App ID with it; after that a store build's
automatic signing takes it into the profile. Before that, the upload is refused ("doesn't
support the iCloud.<app id> iCloud Container", found 2026-12-07) and `upload` says what to do.
A profile named for a device build must already grant it, or the build refuses (a phone would
refuse the install). With `files: true` the build also writes `NSUbiquitousContainers`, which
shows the folder in iCloud Drive under the app's name; with `files: 'private'` it writes none,
and the files sync in the container without being listed anywhere.

An app that declares `siri` needs Siri on its App ID, and one that declares `car` CarPlay audio:

- **Siri** is a switch: the account holder turns it on for the App ID (Certificates, Identifiers &
  Profiles › Identifiers), or a store build's automatic signing does. Profiles made before then
  have to be made again.
- **CarPlay audio** is Apple's to grant, on request (developer.apple.com/contact/carplay).
  Declare `car` only once it is granted and turned on for the App ID: until then a phone build is
  refused here and a store export by Xcode. In the Simulator a debug build has it at once
  (I/O › External Displays › CarPlay). A release build for the Simulator carries no entitlements,
  so neither is in it and `can('siri')` is false.

An app that names `products` sells on Google Play once the product exists in the Play Console
with the same id (a subscription needs a base plan, renewing every week, month or year: the page
has no word for another period, and `prices()` leaves it out) and the app is installed from Play,
a testing track included. Licence testers (Play Console › Setup › Licence testing) buy without
being charged. Every Android build of that app has Billing in it.

## A review covers every upload

An app has no npm version to key a pre-release review on: it uploads build numbers several times
a day. So `upload` checks one covered the tree it is about to send, and refuses before building
anything when none did, saying what to run:

```sh
# after the pre-release review (tosijs-coding-practices), once its majors are fixed:
bunx tosijs-native reviewed --tier always-on --report reviews/<name>.md   # then commit review-record.json
```

- The tiers are how much was looked at, in [practices' review.md](https://github.com/tonioloewald/tosijs-coding-practices/blob/main/practices/review.md):
  **always-on** (correctness, security, what else it touches), **pre-minor** (those, with efficiency, docs and what a
  store's reviewer would cite) and **store** (that last alone). Any review will do that ends in a line `Verdict: GO`,
  `GO_WITH_FOLLOWUPS` or `BLOCK`, in a file in the app's git repository.
- A tester upload (iOS `--internal`, Google Play's internal track) needs an **always-on**
  review (or pre-minor).
- What a store reviews (iOS without `--internal`; Google Play's closed and open tracks, whose bundle
  can be promoted to production) needs a **pre-minor** review
  (or always-on and store, both recorded for one tree).
- Covered means HEAD is the recorded commit, or follows it with nothing that ships changed:
  review reports, `checks/` (device checklists and their answers), tests (`*.test.*`),
  `review-record.json` and Markdown at the repository's root don't ship. Uncommitted changes to anything that ships are
  refused, since an upload builds the working tree.
- The web build is not covered when git ignores it, as it usually does: one older than the reviewed
  commit is refused, and one made since from other source can't be told. Build it from the reviewed
  tree just before you upload.
- `reviewed` refuses a report whose verdict is BLOCK or that states none. A second tier recorded
  for the same tree is added to the first, its record committed in between or not.
- `upload --unreviewed "<why>"` sends anyway and appends why to `reviews/unreviewed-uploads.md`,
  to commit. It's for an emergency.

## The App Store (iOS)

```sh
bunx tosijs-native upload --target ios --team <id>              # for TestFlight and App Review
bunx tosijs-native upload --target ios --team <id> --internal   # internal TestFlight only
```

Each needs a review covering the tree (above): pre-minor for the first, always-on for `--internal`.

`upload` makes a new store build (never one left from before, which could hold an older web
build) and has Xcode export it: Xcode signs it with the team's Apple Distribution certificate
and an App Store profile and sends it to App Store Connect. It is the one command that acts in
an account: Xcode uses the Apple account it is signed in to (Xcode, Settings, Accounts), and
makes the certificate and the profile if the team has none, which needs an account role
allowed to (the Account Holder or an Admin). It never runs on its own, and nothing here reads a
key or a password. Before the first upload, App Store Connect needs the app's record (Apps,
New App) with the config's `appId` as its bundle id.

Instead of Xcode's signed-in account, Xcode can use an App Store Connect API key (Users and
Access, Integrations, App Store Connect API; an Admin key, so Xcode may make the certificate):
`--api-key <AuthKey_….p8> --api-key-id <key id> --api-issuer <issuer id>`, or
`APP_STORE_CONNECT_API_KEY_PATH`, `APP_STORE_CONNECT_API_KEY_ID` and
`APP_STORE_CONNECT_API_ISSUER_ID` (a missing one is named). The command passes the key's path to
Xcode and never reads it. Keep the key where only you can read it: it can do in App Store
Connect whatever its role allows.

`--internal` marks the build for internal TestFlight testing only: App Store Connect will not
offer it to external testers or App Review, whatever is chosen there later. Use it for any
build that must never reach the store, such as one with everything unlocked for testing.

What App Store Connect checks of an upload, the build has: the SDK and toolchain it was built
with (the `DT*` keys Xcode writes; without them Xcode's export takes the archive for a Mac
app), a privacy manifest (`PrivacyInfo.xcprivacy`: why the shell uses UserDefaults and files'
dates, the APIs on Apple's list it calls), no permission request the config does not declare,
an opaque 1024-pixel icon, and a build number it has not had: a store build's is the moment it
was built in UTC (`261205.95300` is 09:53:00 on 5 December 2026), so it only goes up, whatever
the version. `usesNonExemptEncryption` in the config answers the export-compliance question;
without it App Store Connect asks for each build before it can be tested.

Without a usable account Xcode stops with "Failed to Use Accounts" (its log: no account with
App Store Connect access for the team): sign in again in Xcode, or give an API key.

`build --target ios --store --team <id>` makes the archive alone, to look at or to upload some
other way (Xcode's Organizer opens it). Xcode's export of it as a development build (method
`debugging`, which needs no account) was tried on a real app's archive, and passes.

## Google Play

```sh
bunx tosijs-native upload --target android --keystore <upload.p12> --key-alias <alias> \
  --api-key <service-account.json> [--track internal|closed|open] [--notes <file>]
bunx tosijs-native status --target android --api-key <service-account.json>
```

`upload` makes a new bundle signed with the app's upload key (passwords in
`TOSIJS_KEYSTORE_PASSWORD` and `TOSIJS_KEY_PASSWORD`; Play re-signs it with its own app signing
key) and sends it to a Google Play testing track as the release `<version> (<version code>)`,
rolled out to that track's testers: internal testing by default (`--track closed` or `open`
for the others). `--notes` is a file of release notes, as the Play Console takes them pasted
(`<en-US>…</en-US>`, a block a language, at most 500 characters each) or plain text for the
default language; they are checked before anything is built. Production is never sent: that
stays the account holder's step in the Play Console. `status` lists what each track holds,
reading only.

The key (`--api-key`, or `GOOGLE_PLAY_API_KEY_PATH`) is a Google Cloud service account's JSON
key. The account needs no Google Cloud roles, only the Google Play Android Developer API turned
on in its project; what it may do is what the Play Console grants it (Users and permissions,
Invite new users, its email, then App permissions for the app alone): **View app
information** to read, **Release apps to testing tracks** to upload, and **Manage testing
tracks and edit tester lists** if it keeps the testers too. Leave out production releases,
store presence (it covers prices and in-app products as well as the listing), policy
declarations (Data safety) and financial data. Unlike the App Store key, this one is read by
the command, in its own process and only to sign its request for a token; neither the key nor a
token is printed or passed on. A key other users of the computer can read (a browser saves the
download that way) is made readable by you only.

Play takes a new app's first bundle only through the Play Console's website: `upload` works
from the second. The first through the API, a podcast app's tester build, went to internal
testing and was rolled out to its testers on 2026-12-11, while the app was still a draft Play
had not reviewed. If Play answers that an app not yet reviewed takes only a draft release ("Only
releases with status draft may be created on draft app"), `upload` leaves it as a draft and
says where to roll it out; if Play holds changes for the account holder to send for review, the
release waits for them there (Publishing overview), and `upload` says so.

## Not built yet

- A Mac App Store build (sandboxed, with a category): the `mac` target makes the same app
  as `mac-direct` today. PLAN.md, spike 4.
- Windows, Linux and Steam through this command. Linux builds only for the hello app
  (`bun run linux deb`).
- Uploading to the Mac App Store, and a universal (Intel and Apple silicon) Mac app.
- `--debug` for anything but this package's own checks, and a way to load the page from a
  dev server while it is being written.
- An app `category` (Android 16 honours a game's
  orientation on tablets by it; the Mac App Store needs one).
