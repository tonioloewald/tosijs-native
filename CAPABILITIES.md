# Capabilities: design and plan

**Status:** plan (2026-11-24, board #4236). The design below is decided; the per-target
tables are filled in from the spikes as they report, and each phase is marked when its
contract cases pass in the shells.

The first contract covered what a paid game needs to exist: entitlements, purchases,
achievements, saves, pause and resume, the splash. This adds what an app needs to be a good
citizen of its platform:

| capability | what the app gets |
|---|---|
| `cloudSaves` | saves that survive a reinstall and follow the player to their other devices |
| `files` | a folder of the player's own documents (an iCloud Drive folder on Apple), and open and save dialogs |
| `share` | the system share sheet |
| `openExternal` | opening a link in the system browser or mail app |
| `keepAwake` | the screen stays on while the player plays without touching it |
| `notifications` | a local notification at a time the app chooses |
| lifecycle (always on) | `pause` and `resume` that are true after a sleep, and time to finish saving before the app is suspended |
| `tasks` | periodic work that is guaranteed to run by the next time the app is in front, and may run in the background |
| `camera`, `microphone`, `geolocation`, `motion` | the web build may use that device permission, and nothing else |
| purchases (already in the contract) | made real: StoreKit 2 in the Swift shell |

Mac, iOS and Android come first. Windows and Linux follow. tvOS and the XR platforms are not
targets yet, but no decision here may shut them out.

## Decisions

### 1. A capability is declared in the config, or it does not exist

Three gates, each closed by default:

1. **The config declares it.** `capabilities` in `tosijs-native.config.ts` lists what the app
   uses. The shell is generated with only those entitlements, usage strings and manifest
   permissions, and its bridge refuses the methods of anything else. An app that never
   shares has no share code it can reach.
2. **The target has it.** The shell reports what it can do here (`info.capabilities`): the
   declared set, less what this platform or this install lacks (no share sheet on Linux, no
   iCloud account on this Mac).
3. **The player grants it**, where the platform asks them (`permissions`).

The config travels into the shell as a resource the page cannot change
(`tosijs-native.config.json`, written at build time). The shell reads its permissions from
that file, never from anything the page says. On the web there is no boundary to defend (the
page is the app), and the web fallback takes the same list as an option so it behaves the same.

### 2. Absent is an answer; undeclared is a bug

- Calling a capability the **config does not declare** throws, naming it, as an unknown
  product id does. It is a mistake in the app, and it should fail in development.
- Calling a declared capability the **target lacks** is not an error. The call resolves with
  an `unavailable` outcome, and `native.can('share')` answers synchronously beforehand. A
  game writes one code path, with no platform checks.

### 3. The contract promises the portable part; a target may do better

The contract states what holds on every target, and that is what the suite tests. For
example, a periodic task is promised to run by the next time the app is in front; iOS or
Android may also run it in the background, and no game logic may depend on that. Likewise
`durability` says honestly what saves survive on this install.

### 4. JS decides once; the shell enforces what is a matter of trust

Mapping, validation and bookkeeping stay in `createNative`, written once: ids, limits, the
pause and resume state, the task schedule. A shell re-checks only what a hostile page could
abuse: whether a capability is declared, and which URLs may be opened. Those rules are kept
simple enough to be the same few lines in Swift, Rust and Kotlin.

### 5. Nothing in the protocol assumes a DOM, a local disk or a person

The bridge stays `call(method, args)` and `on(event, listener)` with JSON payloads. A host
with no web view (tvOS) or no durable local storage could implement it. The JS halves use
`visibilitychange` and web APIs where they exist, and never require them. Every method that
needs a person (a share sheet, a permission prompt, a purchase) has an outcome for "nobody
answered", and the contract suite can run unattended.

### 6. One limit everywhere

With `cloudSaves` declared, `saves` enforces the limits of the smallest cloud store on every
target, in JS: a game that saves on the desktop saves on the phone and would on a TV. Bigger,
user-visible data goes in `files`.

## The config

```typescript
export default defineConfig({
  appId: 'net.tosijs.manta',
  name: 'Manta',
  products: [{ id: 'full_game', grants: ['full_game'] }],
  achievements: [{ id: 'first_flight', name: 'First flight' }],
  targets: ['web', 'ios', 'mac', 'steam'],
  capabilities: {
    cloudSaves: true,
    share: true,
    keepAwake: true,
    notifications: true,
    // links the app may open outside itself: 'mailto:' or an https prefix with a path
    openExternal: ['https://tosijs.net/', 'mailto:'],
    // device permissions for the web build: the value is the reason the player is shown
    camera: 'Scan a code to join a friend',
  },
})
```

`capabilities` is optional, and a config without it gets none. `defineConfig` refuses an
unknown capability, a device permission with no reason, and an `openExternal` entry that
could match more than it says (an https entry must end its host with `/`).

## The protocol

Additions to `src/bridge.tjs`. Every shell answers every method: one for a capability it
lacks answers `unavailable`; one for a capability the config does not declare is refused.

| method | args | result |
|---|---|---|
| `info` | `{}` | adds `capabilities: [name]`: the declared ones this install really has |
| `lifecycle.settled` | `{}` | `{}`: the page has finished its pause work, so the shell may stop holding the app awake |
| `awake.set` | `{ on }` | `{ on }`: the state the system is really in |
| `share.open` | `{ title?, text?, url?, files?: [{ name, type, base64 }] }` | `{ status }`: `shared`, `cancelled` or `unavailable` |
| `links.open` | `{ url }` | `{}`; refused if the config does not allow the URL |
| `permissions.query` | `{ name }` | `{ state }`: `granted`, `denied`, `prompt` or `unavailable` |
| `permissions.request` | `{ name }` | `{ state }`, after asking the player if the platform allows asking |
| `notifications.schedule` | `{ id, title, body, at }` | `{ status }`: `scheduled`, `denied` or `unavailable` |
| `notifications.cancel` | `{ id }` | `{}` |
| `notifications.pending` | `{}` | `{ ids: [id] }` |
| `files.*` | | see Files, below |

| event | payload |
|---|---|
| `pause`, `resume` | unchanged; a shell may now also send them itself (sleep, wake, the app switcher) |
| `store.changed` | `{ keys: [key] }`: saves changed from outside this run (another device, another tab) |
| `notification` | `{ id }`: the player opened the app through this notification |
| `files.changed` | `{ names: [name] }` |

## The API

```typescript
native.can('share')                       // synchronously: declared, and this target has it

native.on('pause', async () => { await saveGame() })   // awaited; the shell holds the app until it settles
native.on('resume', ({ away }) => clock.skip(away))    // ms since the pause, true across a sleep

native.saves.onChange((keys) => reloadSlots(keys))     // another device saved

await native.share({ text: 'I scored 9000', url, files })     // { status }
await native.openExternal('https://tosijs.net/privacy/')
await native.keepAwake(true)                                    // resolves with the real state
await native.permissions.query('notifications')                 // 'granted' | 'denied' | 'prompt' | 'unavailable'
await native.permissions.request('notifications')
await native.notifications.schedule({ id: 'fleet', title, body, at })   // { status }
native.notifications.onOpen((id) => showFleet())
native.tasks.every('daily', { hours: 24 }, async () => refresh())
```

## Lifecycle: pause, resume, sleep and background time

- **Alternation is guaranteed in JS.** `createNative` keeps the paused state, so listeners
  see `pause`, then `resume`, strictly alternating, whoever reports them: the web view's
  `visibilitychange`, the shell's own notifications (the app switcher, lock, sleep and wake),
  or both at once.
- **`resume` says how long.** `{ away }` is wall-clock milliseconds since the pause, so a
  game can skip its clock instead of simulating an eight-hour frame.
- **A sleep nobody announced is still reported.** A one-second heartbeat notices when the
  wall clock jumped while the page thought it was active (the process was frozen), and
  reports a `pause` and a `resume` with the gap. This works on any host with timers, with no
  native code, so it covers Windows, Linux and any future shell on day one.
- **Pause listeners may be async, and are waited for.** After the listeners and the save
  queue settle, the API tells the shell (`lifecycle.settled`). A shell that can buy time
  (an iOS background task, a macOS activity) starts holding when it reports the pause and
  stops on `lifecycle.settled`, or when the system's limit runs out.
- **`keepAwake`** is the other half of sleep: a game played with a controller, or a cutscene,
  touches nothing and the screen dims.
- **Tasks** (`tasks.every`) record when each last ran in the shell's own records, not in the
  game's saves. A due task runs when the API starts and on every resume. Where the platform
  grants background runs, the shell may wake the page for one.

## Saves, cloud saves and files

- `saves` stays key-value strings. With `cloudSaves`, the Swift shell mirrors it to the
  iCloud key-value store (the one Apple store that also exists on tvOS), the local file stays
  what reads come from, and a change from another device arrives as `store.changed`, which
  updates the synchronous cache and fires `saves.onChange`. Conflicts are last writer wins
  per key, and the game is told.
- On Android, `cloudSaves` turns on Auto Backup of the save file: it survives a reinstall
  and a new phone, but does not sync live. `durability` says `reinstall`; there is no
  `store.changed`.
- `files` is for documents the player can see and take elsewhere (Dramatis's characters,
  #3741): a named folder that is the app's iCloud Drive folder on Apple and a plain folder
  elsewhere, plus open and save dialogs. Bytes cross the bridge as base64.

## Per target

Filled in from the spikes (`spikes/` findings are summarised in SHELLS.md as they land).

## Phases

Each phase lands with its contract cases, a test that proves each case can fail, the web
fallback passing, and the shells passing or reporting `unavailable`.

1. **Foundation:** `capabilities` in the config, the shell config resource, `info.capabilities`,
   `native.can`, refusal of the undeclared. Lifecycle: alternation, `away`, the heartbeat,
   the pause hold.
2. **Keep awake, open external, share.**
3. **Cloud saves:** `store.changed`, limits, the iCloud key-value store in the Swift shell,
   Auto Backup on Android.
4. **Permissions and notifications.**
5. **Purchases with StoreKit 2** in the Swift shell (spike 3, #3581).
6. **Files** (#3741).
7. **Tasks**, then background runs where a spike shows the page can be woken.
8. **Hardening the bridge:** the main frame of the app's own origin only, no navigation away,
   a content security policy from the config.

## What needs the owner

Collected here as the phases find them (an iCloud container and provisioning profile, a
sandbox purchase on a real device, a Play Console app for billing, two devices for sync).
Checks only a person can make are posted as test checklists, not asked in chat.
