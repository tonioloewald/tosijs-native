# Config

One file, `tosijs-native.config.ts`, describes the app to every target. Shells are generated
from it, and the JS API checks ids against it, so a typo in a product or achievement id fails
at the call instead of silently never unlocking.

```typescript
import { defineConfig } from 'tosijs-native'

export default defineConfig({
  appId: 'net.tosijs.manta',
  name: 'Manta',
  products: [{ id: 'full_game', grants: ['full_game'] }],
  achievements: [{ id: 'first_flight', name: 'First flight' }],
  targets: ['web', 'ios', 'mac', 'steam'],
})
```

## Products grant entitlements

A **product** is what a store sells; an **entitlement** is what the game asks about. They are
separate because the store's ids are not the game's business: a launch-sale SKU and the
regular SKU can both grant `full_game`, and the game still asks one question.
`native.entitlements.has('full_game')` is manta's `hasFullGame()`, generalised.

Native shells only ever report **product ids**. The mapping to entitlements happens here, in
JS, once, so no shell re-implements it.

A product is a one-time purchase unless it says it is a **subscription**: an auto-renewing
one, owned while it is paid for, with the store's subscription group and its period.

```typescript
products: [
  { id: 'unlimited_shows', grants: ['unlimited'] },
  { id: 'cloud_yearly', grants: ['cloud'], subscription: { group: 'Cloud', period: 'year' } },
],
```

The shells need nothing more: StoreKit and Play Billing know which of their products renew,
and report one as owned only while it is active. The group and the period are for the local
test store a debug build carries (bin/ios.ts), so a subscription can be bought, renewed and let
lapse with no App Store Connect.

## Capabilities are declared, or they do not exist

`capabilities` lists what the app uses beyond the basics. It is optional, and an app that
leaves it out gets none: a shell is generated with only the entitlements, usage strings and
permissions the config declares, and its bridge refuses the rest.

```typescript
capabilities: {
  keepAwake: true,                               // the screen stays on during play
  share: true,                                   // the system share sheet
  openExternal: ['https://tosijs.net/', 'mailto:'],  // links the app may open outside itself
  network: ['https://cdn.tosijs.net/'],          // where the page may load data from
}
```

| capability | value | what it allows |
| --- | --- | --- |
| `camera`, `microphone`, `motion` | the reason, as the player is shown it (no system shows `motion`'s today) | the web build may use that device permission (`getUserMedia`, device motion) |
| `takePhoto` | the reason, as the player is shown it | on an iPhone or iPad, a file input for pictures (`accept="image/*"`) offers Take Photo and the photo library; the page itself never gets the camera. Without `takePhoto` or `camera` it opens Files, where a picture can still be picked. Needs nothing on Android, whose file inputs open the system's picker, and where no camera permission is asked for. An input that could bring a film as well (no `accept`) offers pictures and Files, and one for films alone opens Files: a film needs `camera` and `microphone` both. `camera` allows this too: declare one of them |
| `location` | the reason, or `{ reason, background, approximate }` | `native.location`: where the device is, while the app is in use, and with `background` a route the player starts that keeps recording when they leave the app |
| `cloudSaves` | `true` | saves survive a reinstall and follow the player to their other devices, where the platform has a cloud store |
| `deviceBackup` | `true` | the app's own data (the save file, the `files` folder and the settings) goes into the device's own backup on Android too (Google's automatic backup, in the player's own Google account), as an app's storage already does in iOS's iCloud and computer backups: restored on a new phone, never synced between devices. Downloads are left out: they can be fetched again. tosijs-native sets no size limit of its own (unlike `cloudSaves`), but Google keeps at most 25 MB per app and backs up nothing to the cloud past it (a transfer to a new phone has no limit). End-to-end encrypted with the screen lock on Android 9 and later, where one is set. `native.can` says yes on Android and iOS, not on the Mac, where Time Machine is the user's choice |
| `files` | `true`, or `'private'` | `native.files`: a folder of files. `true`: the player's own documents, a folder they can find (the Files app, Finder). `'private'`: the app's own data, never shown to the player (an app that wants them to have a copy offers export and import itself) |
| `cloudFiles` | `true` | with `files`: that folder in the player's iCloud, so their iPhone and iPad (signed in to the same iCloud account) share it; with `files: true` the Files app shows it under iCloud Drive, with `'private'` nothing shows it; the device's own folder where iCloud isn't available (`native.files.info()` says which) |
| `keepAwake` | `true` | `native.keepAwake(on)` |
| `share` | `true` | `native.share(content)` |
| `notifications` | `true` | `native.notifications`: a local notification at a time the app chooses |
| `openExternal` | a list of link prefixes | `native.openExternal(url)`, for a URL that starts with one of them |
| `network` | a list of https prefixes | the page may load data from them: `fetch`, a WebSocket, images, media and fonts |
| `reviews` | `true` | `native.reviews`: the store's own rating prompt, and its write-a-review page |
| `tasks` | `true` | `native.tasks`: the app's one background task, run at most once per interval |
| `library` | what it holds: `'podcasts'`, `'music'`, `'audiobooks'` or `'radio'` | `native.library`: the page says what can be played, by name, and answers when something is asked for. Needs `backgroundAudio` |
| `siri` | the reason, as the player is shown it | with `library`: the player can ask Siri for something by name (iOS; `permissions.request('siri')` asks them first) |
| `car` | `true` | with `library`: the car's screen shows its tabs (CarPlay, once Apple has granted the app its CarPlay audio entitlement) |
| `backgroundAudio` | `true`, or `'speech'` | `native.media`: audio the player started keeps playing in the background, with the system's media controls. `'speech'` (a podcast, an audiobook): the system pauses it for a short spoken prompt (Siri, a navigation app's directions) instead of playing it on quieter, as it does music (iOS's spoken-audio mode; Android's speech content, paused where it would be ducked) |
| `settings` | a schema (tosijs-schema) | `native.settings`: the app's settings, shown where the platform shows them (the iOS Settings app, Android's App info, the Mac's Settings…); see Settings |
| `appLinks` | `{ domains, paths }` | links to the app's own site open the app where it is installed (Universal Links on iOS, App Links on Android): `native.appLinks.initial()` and `native.onAppLink(listener)`; see Links that open the app |

A device permission is declared by giving its reason, because the platform shows the player
that sentence when it asks (`camera: 'Scan a code to join a friend'`). A build gets the
usage strings for exactly the permissions declared, and the shell refuses the rest without
asking the player.

## The app's languages

`languages` lists the languages the app is in, its own first. Apple shows it on the App Store's
page, and uses it for the system's own words inside the app (a menu's Copy, a file input's Take
Photo) and for the sentence a permission is asked with. Left out, an app is in English as far as
Apple knows, whatever its page says.

```typescript
languages: ['fi', 'sv', 'en'],
capabilities: {
  takePhoto: {
    fi: 'Ota kuva tuotteesta.',
    sv: 'Ta en bild av varan.',
    en: 'Take a picture of the item.',
  },
}
```

A reason (of `camera`, `takePhoto`, `microphone`, `siri`, or `location`) is one sentence for
everybody, or one for each language, as above; location's goes in its long form,
`location: { reason: { fi: '…', en: '…' } }`. The app's own language has to be among them, and
a language with none of its own is shown that one. The codes are the web's own:
`fi`, `pt-BR`, `zh-Hans`. The page chooses its language as on the web (`navigator.languages`),
and the list changes nothing there. Google Play takes an app's languages from its store listing.

## Location

Location is a device permission too, declared by its reason. It goes through the shell, never
the web view's own `navigator.geolocation`, which the system web views cannot gate per
request.

```typescript
capabilities: {
  location: 'to show the shops near you',      // while the app is in use
}
capabilities: {
  location: {
    reason: 'to record your route',            // what the player is shown when asked
    background: true,                          // a route the player starts keeps recording
                                               //   when they leave the app or lock the screen
    approximate: true,                         // never more precise than about a kilometre
  },
}
```

`background` needs only the player's "while using the app" permission, because the player
starts the recording while the app is in front and the system shows it while it runs (the
location indicator on iOS, a notification on Android). Location while the app is closed,
or "always" permission for geofences and background task runs, is not offered: it costs a
second permission prompt and a store review of its own.

An `openExternal` entry is `'mailto:'`, an https prefix that ends its host with a `/`
(`'https://tosijs.net/'`, `'https://tosijs.net/docs/'`), or `'https://'` alone, which allows
any https link and says so. The `/` is required because `'https://tosijs.net'` would also
match `https://tosijs.net.example.com`.

## The network is closed until the config opens it

A page in a shell is served from the app itself, and by default that is all it can reach:
a `fetch` to anywhere else is refused, and so is an image or a stream from another site. An
app that needs the network says where:

```typescript
capabilities: {
  network: ['https://api.example.com/', 'https://cdn.example.com/assets/'],
}
```

An entry is written as an `openExternal` entry is: an https prefix that ends its host with
a `/`, or `'https://'` alone for any https address, which says so. An entry also allows a
WebSocket to the same host (`wss:`). Plain `http:` is never allowed.

What an entry opens is **data**: `fetch`, `XMLHttpRequest`, WebSocket, images, audio and
video, fonts. It never opens code. Scripts, stylesheets and frames come from the app's own
files whatever the config says, because a remote script would run with the bridge: bundle
them. On the web the page is the app and nothing enforces this; in a shell the policy is
served with every page (`contentSecurityPolicy`), and an Android app that declares no
network is not given the permission to use one at all.

## What the build needs

`tosijs-native build` makes each target's app from this file and the web build beside it.
Four optional fields say where things are; each has a default.

```typescript
export default defineConfig({
  appId: 'net.tosijs.manta',
  name: 'Manta Recon',
  shortName: 'Manta',        // under the icon, where the full name is too long
  version: '1.2.0',          // default: the version in the package.json beside this file
  web: 'dist',               // the web build, relative to this file (default 'dist')
  icon: { square: 'icon.svg', layered: 'AppIcon.icon', background: '#101820' },
  // …products, achievements, targets, capabilities
})
```

| field | value | default |
| --- | --- | --- |
| `shortName` | the name under the icon | `name` |
| `version` | three numbers, `1.2.3`: the stores accept nothing else | the `package.json` beside the config |
| `web` | the folder with the web build's `index.html` | `dist` |
| `icon` | a full-bleed square image (SVG, or a PNG of 1024 pixels or more), or `{ square, layered, background }` | a placeholder |
| `appStoreId` | the app's number in the App Store (`'1234567890'`), once App Store Connect has given it one | none: on Apple platforms `reviews.open()` has nowhere to go |
| `orientation` | `'portrait'`, `'landscape'` or `'any'`: how a phone or tablet may be held; or `{ phone, tablet }`, each of those, to hold them apart | `'any'` |
| `launch` | the launch screen: `{ background, image, fit, width }` | the app's icon and name |
| `usesNonExemptEncryption` | App Store Connect's export-compliance question: `false` when the app's only encryption is exempt | none: App Store Connect asks for every build |

In `icon`, `layered` is an Icon Composer bundle (`.icon`) for Apple's layered icons, and
`background` is the colour behind the square in Android's adaptive icon (`#rrggbb`, white
if left out). Never give a pre-rounded icon: every system masks it itself.

## The launch screen

What the player sees from tapping the icon to the page's first frame. The build draws it
twice, so it looks like one screen: as the system's own launch screen (a storyboard on iOS,
the splash screen on Android), and as the shell's view over the web view, which stays until
the page calls `native.ready()`. Say nothing and it is the app's icon, with its name under it.

```typescript
launch: {
  background: '#101820',   // the colour (default: the icon's background, then white)
  darkBackground: '#000000', // the colour in dark mode (default: background)
  android: { background: '#fef7ff', darkBackground: '#141218' },
                           // Android's own, where its look differs (default: the above)
  image: 'splash.svg',     // an SVG or PNG in place of the icon and name; false: the colour alone
  fit: 'center',           // 'center': `width` points wide, in the middle (default)
                           // 'contain': scaled to fit the screen, the colour around it
                           // 'cover': scaled to fill the screen, cropped
  width: 200,              // for 'center' (default 200)
}
```

With `darkBackground`, the screen follows the device into dark mode, as a page with a dark
theme does: without it, a page drawn dark opened from a light launch screen, a flash between
the two. `android` gives Android its own colours, for an app whose page looks different there
(Material's backdrop beside Glass's gradient): the launch screen should be the colour the page
appears on. An SVG is drawn at every size a screen needs; a PNG for `contain` or `cover` should be big
enough for the largest tablet (2732 pixels on its long side). Call `native.ready()` once
the first frame is drawn: until then the launch screen covers the page. Android 12 and
later always open with the system's own splash, which can only show a colour and an icon,
so there the image appears a moment after the colour.

The name is black or white, whichever reads better on the colour. In a car (`car`), the first screen is
the name and the system's spinner until the page gives its library: a car takes no picture there.

`usesNonExemptEncryption` answers the question App Store Connect otherwise asks of every
build before it can be tested or reviewed: whether the app uses encryption that is not exempt
from export rules. An app whose only encryption is the system's (HTTPS, and the web view's own
`crypto`) can usually answer `false`; Apple's documentation on export compliance says what
counts, and the answer is yours to give. Left out, the build does not answer, and App Store
Connect asks.

`orientation` holds a phone or tablet the way the app is designed for. On an iPad, an app
held to one orientation runs full screen and gives up multitasking (App Store Connect refuses
an iPad app that multitasks without all four orientations), and one that turns may be put in a
window of any shape. Apple has deprecated the full-screen key since iPadOS 26, and Android 16 on
a large screen may put any app in a window, so a layout should not assume the screen's aspect.

`{ phone: 'portrait', tablet: 'any' }` holds a phone upright and lets a tablet turn: an app made
for one hand that is also a counter's till on an iPad (each side left out is `'any'`). The phone's
goes to iPhones and to Android, whose manifest can't tell a tablet apart; Android 16 lets a
screen 600 dp and wider turn anyway.

The app id is used as it is written on Apple platforms. Android does not allow `-` in one,
so there it becomes `_` (`net.tosijs.native-hello` is `net.tosijs.native_hello`).

## What the package needs from its host

The language, and nothing else: no DOM, no `URL`, no `fetch`. So the same API and config
run in a browser, in a web view, and in a bare JavaScript engine, which is all a platform
with no web view offers. Timers are used where they exist (the heartbeat that notices a
sleep), and the contract suite needs `setTimeout`. `src/headless.test.ts` runs the suite in
a context with only that.

## Cloud saves have one size everywhere

With `cloudSaves` declared, `saves` enforces `SAVE_LIMITS` on **every** target, in JS, so a
save that fits on the desktop fits on the phone. They are the limits of the smallest cloud
store a shell uses (Apple's iCloud key-value store, which holds 1024 keys and 1 MB): 256
keys, a key of at most 64 bytes, and 1,000,000 bytes in total, counted as the UTF-8 bytes of
every key and value. The margin is real: a removed key keeps counting against the 1024 until
the removal has synced, and the shell needs room for its own records. A save that would go
over throws a `QuotaExceededError`, as `localStorage` does. Without `cloudSaves` there is no
limit. Bigger data belongs in files.

## defineConfig

Validates the config and returns it. Beyond the shape, it refuses what the shape cannot say:
duplicate ids, a product that grants nothing, and an app id that a store would reject.

## What the config declares

`declaredCapabilities(config)` is the config's capabilities with the switched-off ones
removed: the one reading of "is this declared" that the API, the web fallback and the
shells' generated config all share.

`permissionReasons(config)` is what each language is shown when a permission is asked for, by
capability, where the config gives more than one: `{ takePhoto: { fi: '…', en: '…' } }`. A
build writes them where the platform looks (Apple's `<language>.lproj/InfoPlist.strings`).

`locationOptions(value)` is a `location` declaration in its long form,
`{ reason, background, approximate }`, with the two switches false when left out.

## The launch screen

`launchScreen(config)` is the config's `launch` with its defaults filled in: `background` falls
back to the icon's background, then white; `darkBackground` to `background`; `android`'s colours
to those, each the same way; `fit` to `'center'` and `width` to 200 points when there is an image.
With no image, `name` is the app's, drawn under its icon in `text` (`darkText` in dark mode): black
or white, whichever stands out more. `name` is null with an image, and with `image: false`.

## Links the app may open

`allowedLink(entries, url)` returns the link when the `openExternal` entries allow it, and
`null` when they do not. A link is allowed when it starts with an entry and means what it
reads: it must be written in full, as a browser's address bar shows it
(`https://tosijs.net/docs/`, lower-case host). Anything a browser would quietly turn into a
different address is refused rather than tidied: a backslash, a user name, a `.` or `..`
step in the path (encoded or not), a space or control character. Only `https:` and
`mailto:` links can ever be allowed.

The rule is plain string work on purpose. Every shell applies it again natively, because the
page is on the other side of a trust boundary, and the same few lines in JS, Swift, Rust and
Kotlin cannot disagree the way four URL parsers can.

## Links that open the app

`appLinks` claims links to the app's own site: where the app is installed, a link to one of
its `domains` whose path is one of its `paths` opens the app instead of the browser
(Universal Links on iOS, App Links on Android). Where it is not installed, the same link opens the site, so a link
the app shares works for everyone.

```typescript
capabilities: {
  appLinks: { domains: ['example.com'], paths: ['/play', '/code'] },
}
```

A domain is a host name as the browser writes it (`example.com`, `www.example.com`: each
host is its own). A path claims itself and everything below it (`/play` claims `/play` and
`/play/7`, not `/player`); `/` claims the whole site. No wildcards: each is written out.

The page hears of a link in two ways, and only of a link the config claims, checked by the
API and again by the shell, whatever the system hands over:

```typescript
const link = await native.appLinks.initial()   // the link that launched the app, or null
if (link) open(link)
native.onAppLink((url) => open(url))           // a link opened while the app runs
```

`initial()` answers once: `null` after that, after a normal launch, and where the install has
no app links. On the web it is the page's own address, when the config claims it, so an app
routes from it the same way everywhere.

Apple checks the claim against the site: each domain serves a file naming the app, and the
build gives the app the domains (the Associated Domains entitlement, `applinks:<domain>`).
`appSiteAssociation(config, team)` is that file's text, for the site's build to serve at
`/.well-known/apple-app-site-association`, over https, as `application/json`, with no
redirect. `team` is the Apple Developer team id.

```typescript
import { appSiteAssociation } from 'tosijs-native'
await Bun.write('dist/.well-known/apple-app-site-association', appSiteAssociation(config, 'ABCDE12345'))
```

Android checks the claim the same way (App Links): the build gives the app a verified intent
filter for the domains and paths, and each domain serves `/.well-known/assetlinks.json` naming
the app's package and the SHA-256 fingerprint of the certificate it is signed with.
`assetLinks(config, fingerprints)` is that file's text. For an app from Google Play the
fingerprint is Play's app signing key (Play Console, App signing), not the upload key; for one
installed from a computer, the key that signed it (a debug build's, `keytool -list -v -keystore
~/.android/debug.keystore`). List both to have links open either. Until the file is there,
Android shows the link in a browser, or asks.

```typescript
import { assetLinks } from 'tosijs-native'
await Bun.write('dist/.well-known/assetlinks.json', assetLinks(config, ['14:6D:E9:…:5D']))
```

`allowedAppLink(appLinks, url)` is the rule: it returns the link when it is https, its host
is one of the domains exactly, and its path is one of the paths or goes on below one, and
`null` otherwise. The query and the fragment are the app's own and the rule ignores them. A
link with no path at all has the path `/`, as HTTP sends it. Like `allowedLink`, it refuses
rather than tidies anything a browser would read as a different address (a backslash, a `.`
or `..` step, encoded or not, a space or control character), and it is the same few lines of
string work in every shell.

`appSiteAssociation(config, team)` is the text of the apple-app-site-association file for the
config's `appLinks`: the app (`<team>.<appId>`) and, for each path, the path itself and what
is below it. Every domain serves the same file.

`assetLinks(config, fingerprints)` is the text of the Digital Asset Links file
(`/.well-known/assetlinks.json`) for the config's `appLinks` on Android: the app's package (its
`appId`, a `-` written `_`, as Android requires and the build writes it) may handle every link
to the domain, when signed with one of `fingerprints`, each a SHA-256 certificate fingerprint as
`keytool` and Play Console print it: 32 pairs of capital hex digits joined by colons.

## What the page may load

`contentSecurityPolicy(config)` is the policy a shell serves with every page: the app's own
files, and the config's `network` entries for data. It is made here, once, and each shell
serves the string it is given, so three shells cannot hold three policies. `shell.connect`
adds what a shell's own bridge needs (Tauri's talks to the page over a local address). With
`downloads` declared, the origins downloads are served from (`tosijs://downloads`, and on
Android `https://downloads.tosijs.invalid`, never the page's own) are listed for media, images and
fetch, and nothing else: not script, not frames.
With `cleartextMedia` declared, `http:` is listed for media, and only media: audio and video from
plain-HTTP addresses, which many podcast feeds still use (the BBC's, behind a redirect that ends
on HTTP). Images, fetch and everything else stay as `network` says.

## The shell's copy of the config

`shellConfig(config)` is what a shell is built with: a JSON file in the app bundle
(`tosijs-native.config.json`) that the page cannot change. A shell reads what it may do from
this file, never from the page.

## Entitlements from products

The one place products become entitlements. Unknown product ids are ignored rather than
refused: a store can report a product this build no longer sells, and owning it must not
break the game.
