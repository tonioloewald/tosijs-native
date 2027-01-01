# The bridge

The **bridge** is the seam every shell implements: the Swift WKWebView shell, the Rust/Tauri
shell, and the web fallback in JS. It is deliberately small and dumb. It moves product ids,
achievement ids and strings, and it knows nothing about entitlements, the config or the
game; the JS API (`createNative`) does all of that once, on top of it.

A bridge is two functions:

- `call(method, args)` returns a promise of the method's result;
- `on(event, listener)` subscribes to an event pushed from the shell and returns an
  unsubscribe function.

`BRIDGE_METHODS` and `BRIDGE_EVENTS` are the whole protocol, as data. The contract suite
checks every bridge against them, and shell code is generated from them, so the list here
is the only place the protocol is written down.

## Methods

| method | args | result |
| --- | --- | --- |
| `info` | `{}` | `{ target, shell, durability, capabilities: [name], playback?, textScale? }`: `playback` is `'native'` where the shell plays audio itself (`playback.*`); `textScale`, the system's text size as a factor of its default (below) |
| `products.owned` | `{}` | `{ owned: [productId] }` |
| `products.purchase` | `{ productId, account? }` | `{ status, owned: [productId], proof?, reason? }` |
| `products.restore` | `{}` | `{ owned: [productId] }` |
| `products.proofs` | `{}` | `{ proofs: [{ productId, proof }] }`: the store's record of each product owned now, or `[]` where there is no store. This and `products.restore` reject when the store couldn't be asked, which is not the same as nothing owned |
| `products.prices` | `{}` | `{ prices: { [productId]: { price, period } } }`: each configured product the store serves, `price` the store's own words for it (localized, with its currency), `period` how often a subscription renews (`day`, `week`, `month`, `year`) or `null` for a one-time product; `{}` where there is no store, and a product the store does not know is left out |
| `products.manage` | `{ productId }` | `{ opened }`: whether the store's page for the player's subscriptions to this app was shown (over the app on iOS, where the answer comes when it closes; Google Play's own page on Android). `false` where no store serves the product |
| `achievements.unlocked` | `{}` | `{ unlocked: [achievementId] }` |
| `achievements.unlock` | `{ achievementId }` | `{ unlocked: [achievementId] }` |
| `store.get` | `{ key }` | `{ value }`, where `value` is a string or `null` |
| `store.set` | `{ key, value }` | `{}` |
| `store.remove` | `{ key }` | `{}` |
| `store.keys` | `{}` | `{ keys: [key] }` |
| `splash.hide` | `{}` | `{}` |
| `lifecycle.settled` | `{}` | `{}` |
| `awake.set` | `{ on }` | `{ on }`, the state the system is really in |
| `links.open` | `{ url }` | `{}` |
| `share.open` | `{ title?, text?, url?, files?: [{ name, type, base64 }] }` | `{ status }` |
| `reviews.request` | `{}` | `{ status }`: `requested` (the store was asked, and decides whether to show its prompt) or `unavailable` |
| `reviews.open` | `{}` | `{ opened }`: whether the store's write-a-review page for this app was opened |
| `tasks.schedule` | `{ every, network }`, `every` in ms (at least 15 minutes) | `{ status }`: `background`, `foreground` or `unavailable` |
| `tasks.cancel` | `{}` | `{}` |
| `tasks.info` | `{}` | `{ every, lastRun }`, ms, `null` when not scheduled or never run |
| `tasks.due` | `{}` | `{ due, deadline }`: a run the system woke the app for, waiting for the page; asking takes it |
| `tasks.done` | `{ ok }` | `{}`: the run is over; the shell records it and tells the system |
| `media.update` | `{ title, artist?, album?, duration?, position?, playing, artwork?, rate?, skip?: { back, forward } }`, times in seconds | `{ status }`: `background`, `foreground` or `unavailable` |
| `media.stop` | `{}` | `{}`: nothing is playing; the system's controls go away |
| `playback.load` | `{ src, seq }` | `{ status }`: `loading`, or `unavailable` where the shell has no player; what follows comes as `playback` events |
| `playback.play` | `{ seq }` | `{ status }`: `ok`, or `unavailable` (so for each of these) |
| `playback.pause` | `{ seq }` | `{ status }` |
| `playback.seek` | `{ position, seq }`, seconds | `{ status }` |
| `playback.rate` | `{ rate, seq }`, more than 0, at most 4 | `{ status }` |
| `playback.volume` | `{ volume, seq }`, 0 to 1 | `{ status }` |
| `playback.unload` | `{ seq }` | `{ status }` |
| `playback.state` | `{}` | `{ state }`: the player as a `playback` event's state, or `null` where nothing is loaded or there is no player |
| `location.current` | `{}` | `{ fix }`: where the device is now, or `null` (not allowed, location off, or no fix within 15 s) |
| `location.watch` | `{ distance }`, metres between fixes (0 for every one) | `{ status }`: `background`, `foreground`, `denied`, `off` or `unavailable` |
| `location.stop` | `{}` | `{}` |
| `location.fixes` | `{}` | `{ fixes: [fix] }`: the fixes the shell has kept since the page last asked, oldest first; asking empties the list |
| `permissions.query` | `{ name }` | `{ state }` |
| `permissions.request` | `{ name }` | `{ state }`, after asking the player if the platform still allows asking |
| `permissions.settings` | `{ name }` | `{ opened }`: whether the system's page where the player can change it was opened |
| `notifications.schedule` | `{ id, title, body, at }`, `at` in ms since 1970 | `{ status }` |
| `notifications.cancel` | `{ id }` | `{}` |
| `notifications.pending` | `{}` | `{ ids: [id] }` |
| `notifications.opened` | `{}` | `{ ids: [id] }`: the notifications the player opened the app through that the page has not been told about, oldest first; asking empties the list |
| `files.info` | `{}` | `{ kind, visible, synced }` |
| `files.list` | `{}` | `{ files: [{ name, size, modified }] }`, `modified` in ms since 1970 |
| `files.read` | `{ name }` | `{ base64 }`, `null` for a file that is not there |
| `files.write` | `{ name, base64 }` | `{}`; replaces the whole file, or leaves the old one |
| `files.remove` | `{ name }` | `{}`; a file that is not there is not an error |
| `settings.values` | `{}` | `{ values: { key: value }, show }`: what is stored, by stored key (`display.size`), and whether the app was opened to show its settings |
| `settings.set` | `{ key, value }` | `{}`; `value` is a boolean, a number or a string |
| `net.text` | `{ url, have? }` | `{ status: 'ok', code, type, text, mark }`, `{ status: 'same', mark }` (only with `have`), `{ status: 'failed', reason }` or `{ status: 'unavailable' }` |
| `downloads.start` | `{ url, name, bytes? }` | `{ status: 'started' }` or `{ status: 'unavailable' }`; the end comes as a `downloads` event |
| `downloads.list` | `{}` | `{ files: [{ name, size, total, ranged, type, src }] }` |
| `downloads.remove` | `{ name }` | `{}` |
| `appLinks.initial` | `{}` | `{ url }`: the link that launched the app, once; `null` after that, and after a normal launch |
| `library.set` | `{ tabs: [{ id, title, icon?, empty?, items: [{ id, title, subtitle?, artwork?, playing?, progress? }] }], names: [title] }` | `{}`: the whole library, each time: what the car's screen shows, and the titles Siri is taught to hear |
| `library.asked` | `{}` | `{ ask }`: a `library` event's payload that came before the page listened, once; else `null` |
| `library.answer` | `{ seq, status, id?, title?, subtitle? }` | `{}`: how an ask ended: `playing`, `notFound` or `failed`; a look, `found` (with what: `id`, `title` and maybe `subtitle`), `notFound`, `failed`, or `unknown` when the page can't say |

A purchase `status` is `purchased`, `cancelled`, `pending` (e.g. Ask to Buy) or `failed`.
A purchase's `account` is the app's account for the player, as a UUID (`ACCOUNT_TOKEN`): the
shell hands it to the store (StoreKit's `appAccountToken`, Play's `obfuscatedAccountId`), so
the store's notifications to the app's server name the account; a shell refuses one that is
not a UUID. A `proof` is a string the app's server checks with the store: StoreKit 2's signed
transaction (a JWS), which says itself what was bought and for whom, or Play's purchase token,
which says nothing by itself (the server asks Google what it is, and whose), and is there
when the status is `purchased`. A `failed` purchase has a `reason`: a sentence for the app's
developer saying why, in the store's own words where it gave some (a product the store did
not serve, purchases turned off on the device, no store in this build). A shell asks the store
again for a product it has not served before a purchase of it fails: a store unreachable for a
moment then serves it.
A share `status` is `shared`, `cancelled` or `unavailable`.
A permission `state` is `granted`, `denied`, `prompt` (the player has not been asked, or may
be asked again) or `unavailable` (this install has no such thing).
A notification `status` is `scheduled`, `denied` (the player has not allowed notifications)
or `unavailable`.
A `fix` is `{ latitude, longitude, accuracy, altitude, altitudeAccuracy, heading, speed, at }`:
degrees, metres (accuracy is the radius the device is within), degrees from north, metres per
second, and `at` in ms since 1970, with `null` for what the device does not know. A watch
`status` is `background` (fixes keep coming when the player leaves the app), `foreground`
(only while the app is in front), `denied` (the player has not allowed location: nothing is
asked, `permissions.request` does that) or `unavailable`.

`durability` says what survives: `reinstall` (a cloud store holds the saves now: iCloud,
Steam Cloud), `backup` (they are in the device's own backup, so they come back with a
reinstall or a new phone if the player has backups on, perhaps a day old: Android),
`device` (they survive a restart but not a reinstall) or `session` (memory only, e.g. a
locked-down web view). It can change while the app runs (the player signs in to iCloud), and
a `store.changed` event carries the new value when it does.

`capabilities` lists the capabilities this install really has: the ones the app's config
declares (see Config), less any this target or this install lacks.

## Capabilities gate methods

`METHOD_CAPABILITY` says which capability each gated method belongs to. A shell is built with
the app's config and **refuses a gated method whose capability the config does not declare**,
with an error naming the capability. That check is the shell's own: the page is on the other
side of a trust boundary, so a shell never takes the page's word for what is declared.

A declared capability the target lacks is not an error. The method answers anyway:
`awake.set` with `{ on: false }`, `share.open` and `reviews.request` with
`{ status: 'unavailable' }`, `reviews.open` with `{ opened: false }`, `appLinks.initial` with
`{ url: null }`. `links.open`
rejects a URL the config's `openExternal` list does not allow, and anything that is not an
`https:` or `mailto:` link.

`media.update` can say more than the title: `artwork`, an https image the config's `network`
allows, which the shell fetches and shows on the lock screen, in Now Playing and in the
notification; `rate`, the playback speed, so the system's progress runs at it; and
`skip: { back, forward }`, seconds, which puts skip buttons in place of next and previous (a
podcast's controls, not a playlist's). The system's skip buttons then reach the page as
`skipForward` and `skipBackward`, with their seconds.

`playback.*` is the shell's own audio player, which `native.media.audio()` drives as an audio
element (src/playback.tjs). `src` is an `https:` address the config's `network` allows (plain
`http:` too with `cleartextMedia`), checked again where each redirect lands, or one of the
shell's own addresses: the app's files, and a download's `src`, played from the file. `seq`
numbers the page's calls; the shell echoes the last it took in each report. A `playback`
event is `{ events: [name], state }`: the audio element's events that happened (`playing`,
`waiting`, `timeupdate` four times a second while playing, `seeked`, `durationchange`,
`loadedmetadata`, `canplay`, `ended`, `error`, and `play` or `pause` when the system did it),
and `state` `{ src, position, duration, live, paused, ended, seeking, readyState, rate, volume,
error, pausedAt, pausedBy, pausedNote, interrupted, seq }`, `duration` `null` until known, `error` `null` or `{ code, message }` (2 the
network, 3 decoding, 4 the source), `pausedAt` when it stopped playing (ms; `null` while it plays, and
until it has played since its source was given). `position` is where it was when it could last say: a
player that failed keeps its place. `pausedBy` is what stopped it (`null` while it plays, and where it has
not since its source was given): `page`; `command`, one of the system's buttons; `interruption`, another
app or a call; `route`, the headphones went; `end`; `error`; or `system`, by itself and nothing said why.
A pause made just after the headphones went, or while another has the audio, is told as `route` or
`interruption`, the page's own too. `pausedNote` is what the system said of it, for a log, or `null`; and
`interrupted` is true from when another takes the audio until it is heard to give it back (which it may
never be) or the player plays again. The system can explain a pause after it was told: a report with no
events then carries the new state. With a source loaded, the system's play and pause act on
the player at once, and still come as `media` events.

`downloads.start` fetches a file (a podcast episode, a video) straight to disk, in a folder of the
app's own that is not backed up and that the system does not clear, under a plain file name, from an https address `network` allows, checked again where a redirect
lands. `bytes: [first, last]` asks for that range; `total` is then the whole file's size (from
the Content-Range), and `ranged` true. The page plays or reads it at `src`, an address the shell
serves with byte ranges (Apple's media stack plays nothing served any other way), in pieces a
few megabytes long however much is asked for, so a large file never sits in memory whole. A
`downloads` event says each one ended: `{ name, status: 'done', size, total, ranged, type, src }`,
`{ name, status: 'failed', reason }` or `{ name, status: 'cancelled' }` (removed while running).
It exists for what a page cannot keep itself: Apple's web view will not play audio the page
stored, nor keep a file of hundreds of megabytes.

`net.text` reads text (a feed, a page) in the shell's own code, where a page's CORS rules do
not apply, so it can read what the page itself may not: most podcast feeds send no CORS
header. It is the `network` capability's, and reads only what the config's `network` list
allows, by `allowedLink`'s rule, checked again by the shell and again on where any redirect
leads; https only, at most 25 MB, for at most 30 seconds. A shell with no HTTP client of its
own (Tauri, for now) answers `{ status: 'unavailable' }`.

Text read again and again (a feed, each hour) is asked for with the `mark` its last answer gave,
as `have`. The shell asks the server for it only if it has changed (`If-None-Match`,
`If-Modified-Since`), and compares what comes with what the mark says came last: where that is the
same, the answer is `{ status: 'same', mark }`, with no text, so none of it reaches the page. One app's
page, thirty podcast feeds read each hour, took 488 MB, and 144 MB asking this way (iOS Simulator,
2026-12-31). A mark is the shell's own and says nothing to the page; one it can't read is as none, and so
is one from another shell. It belongs to the address that answered, past any redirect: a server is sent
only its own headers, and only its own word that nothing changed is believed. An answer other than 200 has
none (`null`).

The `permissions.*` methods take the name of a permission, which is also the capability that
gates them: a shell refuses a `name` the config does not declare, and any name that is not a
permission. `notifications.schedule` with an `id` already pending replaces that
notification. A notification the player taps is reported twice over, so it cannot be missed:
as a `notification` event if the page is listening, and in `notifications.opened`, which
holds it until the page asks (a tap can start the app before any page exists).

Location never asks the player: `location.current` and `location.watch` answer `null` and
`denied` until `permissions.request` with `location` has been granted. While the device's
location is switched off (the player's to turn on, in the system's settings, whatever the
app's permission), `location.watch` answers `off` and records nothing; a shell must not
claim a watch it cannot feed.

`permissions.settings` opens the system's page where the player can change what stands in
the way of a permission, for a button beside "not allowed" or "switched off": on Android the
device's Location page while location is switched off, and otherwise the app's own page
(its notification settings for `notifications`); on iOS the app's page in Settings (iOS has
no public way to its Location Services switch); on a Mac the matching pane of Privacy &
Security, or Notifications. `{ opened: false }` where there is no such page (the web,
Linux). A run with nobody there answers as if it had opened it. A watch runs until
`location.stop`, or until the app ends. The shell keeps every fix the watch gets, in order and
on disk, and tells the page with a `location` event; the page takes them with
`location.fixes`. A page the system paused or stopped while the watch ran takes what was kept
when it runs again, so a fix is never lost and never delivered twice.

The `files.*` methods work in one folder, the app's own. `kind` says what it is: `icloud`
(the app's iCloud Drive folder), `folder` (a plain folder the player can find) or `private`
(storage only the app sees); `visible` and `synced` say the same two facts directly. A
`name` is one plain file name, never a path, and a shell refuses a name with a separator or
a leading dot whatever the page says. `files.list` leaves out anything the app did not
write under such a name. Bytes cross as base64, because the bridge moves strings.

The `settings.*` methods keep the values of the settings the config's `settings` schema
declares, where the platform keeps an app's settings (`UserDefaults` on Apple platforms, which
the iOS Settings app writes too; `SharedPreferences` on Android; the page's storage on the
web). `settings.values` answers only what is stored: the API fills in defaults and reads each
value against the schema, since a platform's own page may store anything its field allows. A
shell refuses `settings.set` for a key the schema does not declare and for a value of the
wrong kind (a toggle's must be a boolean, a number's a number, the rest a string). `show` is
true once, when the system opened the app to show its settings (Android's App info gear): a
`settings.show` event can come before any page exists.

`appLinks.initial` and the `appLink` event carry a link to the app's own site that the system
opened the app with (a Universal Link on iOS): the one that launched it, kept until the page
asks once, and one opened while it runs. A shell hands over only a link the config's
`appLinks` claim, by `allowedAppLink`'s rule against its bundled config, whatever the system
gave it; the API checks again. A link that arrives before the page has loaded is the launch
link, whichever way the system delivered it.

`info.textScale` is the size the player has chosen for text in the system's settings, as a
factor of its default: 1 at the default, more for larger text (iOS's Dynamic Type: 17 points
for body text at the default Large, so 23 / 17 at its largest before the accessibility sizes,
53 / 17 at the very largest; Android's font scale, 0.85 to 2). Absent means 1. A shell also
puts it on the page as the CSS custom property `--tosi-text-scale`, on the root element from
the page's first script (so nothing is drawn at the wrong size), and sends `text.scale` when it
changes. The web view itself doesn't scale text (Android's WebView would, by the same font
scale, so the shell turns that off): a page sizes its text by the variable, as
`calc(17px * var(--tosi-text-scale, 1))`, and the boxes that hold it grow with it.

`lifecycle.settled` tells the shell the page has finished its pause work (its `pause`
listeners and its save queue). A shell that holds the app awake while it is being
backgrounded stops holding when it hears it; every other shell answers `{}`.

## Events

| event | payload |
| --- | --- |
| `pause` | `{}` (the app was backgrounded, or the device is going to sleep) |
| `resume` | `{}` |
| `owned` | `{ owned: [productId] }` (ownership changed outside a purchase call: an approved Ask to Buy, a refund) |
| `store.changed` | `{ keys: [key], durability? }` (saves changed from outside this run: another device through the cloud, another tab; or what survives changed) |
| `notification` | `{ id }` (the player opened the app through this notification) |
| `scroll.top` | `{}` (the system asks the open page to scroll back to its top: a tap on an iPhone's status bar) |
| `text.scale` | `{ scale }` (the player changed the system's text size; `--tosi-text-scale` already says the new one) |
| `files.changed` | `{}` (the app's folder changed from outside: the player's other device, or the player in Finder; list again) |
| `task` | `{ deadline }` (the system woke the app for its background task) |
| `media` | `{ command, position? }` (one of the system's media buttons) |
| `location` | `{}` (the shell has fixes for the page: take them with `location.fixes`) |
| `settings.changed` | `{ keys: [key] }` (settings changed outside this page: in the iOS Settings app, by another window; read them again) |
| `settings.show` | `{}` (the system asks the app to show its settings: Android's App info gear, the Mac's Settings…) |
| `appLink` | `{ url }` (a link the config's `appLinks` claim was opened while the app runs) |
| `playback` | `{ events: [name], state }` (the shell's player: what happened, and where it is now) |
| `library` | `{ seq, from, id?, name?, latest?, look? }` (`latest`: the newest there is, whether or not a name says of what; `look`: only what it would play, nothing started. Something is asked for: `from` is `siri` or `car`; an `id` from the car's list, or a `name` as it was said, or neither to carry on. The page answers with `library.answer` and the same `seq`) |

After `store.changed`, `store.get` answers the new value for each key, or `null` for one that
was removed. When the same key was written here and elsewhere, the shell decides which
survives (the last writer), and `store.get` says which.

A bridge may report `pause` or `resume` more than once in a row (its web view and its
shell can both notice). `createNative` turns that into a strict alternation for the game.

A `pause` listener may return a promise for the work the pause starts. A bridge whose shell
holds the app awake waits for those promises before it lets go; the API's listener returns
one that settles after the game's own pause listeners and its queued saves.

## Errors

A method that fails rejects its promise with an `Error` whose `message` says why. A purchase
the player cancels is **not** an error, it is `{ status: 'cancelled' }`.

`fixProblem(fix)` says what is wrong with a fix a shell sent, or `null` when it is one:
latitude and longitude in range, an accuracy, a time, and the rest numbers or `null`.
