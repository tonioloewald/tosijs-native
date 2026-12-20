# The contract suite

Every bridge passes this suite: the web fallback, and each native shell. It is the evidence
behind "swapping a shell is a config change".

It has **no test-runner dependency**. Each case is a name and an async function that throws
on failure, so the same cases run under `bun test` against the web fallback and inside a
Swift or Tauri shell's own web view, where there is no `bun:test`. `runContract()` runs them
all and returns a report; `src/contract.test.ts` adapts them to `bun test` one case per test.

## The harness

A shell under test supplies a **harness**:

- `make(capabilities)` returns a fresh bridge with no saves, purchases or achievements,
  built for `CONTRACT_CONFIG`, or, when `capabilities` is given, built as if the config
  declared exactly those (which is how the suite checks that the undeclared is refused);
- `expects`, optionally, lists the capabilities this shell must report for
  `CONTRACT_CONFIG`, so a shell that quietly lost one fails instead of skipping its cases;
- `completes`, optionally, lists the interactions that finish with no person present:
  `'links'` (opening a link), `'share'` (a share sheet) and `'prompts'` (asking the player
  for a permission). A shell under an unattended run validates the call and answers without
  showing anything; the cases that need the real thing are skipped where it cannot;
- `purchases` is `'approve'` when a purchase completes without a person (the web fallback,
  a StoreKit test configuration), or `'manual'` when it cannot, which skips the cases that
  buy;
- `reopen(bridge)`, optionally, returns a new bridge over the same persisted state, as
  if the app had been quit and relaunched;
- `simulate`, optionally, has `pause()` and `resume()` functions that make the shell emit
  those events, for the shells that can, and `saved(bridge, key, value)`, which makes a save
  arrive as if another device had written it (`value` is `null` for one removed there),
  `filed(bridge, name, base64)`, which puts a file in the app's folder from outside,
  `opened(bridge, id)`, which is the player opening the app through that notification,
  `refunded(bridge, productId)`, which is the store taking that purchase back (a refund),
  outside any call the game made, `expired(bridge, productId)`, which is that subscription
  lapsing (its period over, not renewed), `slowStore(bridge, seconds)`, which is the store
  taking that long to say what is owned the next time it is asked, as on a weak connection
  (a shell that keeps nothing of what the store said need not have it), `unserved(bridge,
  seconds)`, which is the store serving none of the app's products for that long from now, as
  when it is unreachable (0: served again at once), `located(bridge, fixes)`, which is the device
  reporting those positions to the watch, in order, `top(bridge)`, which is the player
  tapping an iPhone's status bar, and `appLink(bridge, url, launch)`, which is the system
  handing the shell a link to the app's site (a Universal Link), the one that launched the
  app when `launch` is true, else one opened while it runs.

- `holding()`, optionally, answers whether the shell is holding the app awake right now,
  for the shells that hold it while the page pauses.

The suite's own files are all named `contract-…`, and a shell's fresh state removes only
those, so running it never touches a file the player made.

A case that needs something the harness lacks is **skipped and reported as skipped**, never
passed.

## runContract

Runs every case (or only the one named `only`) and reports each as `passed`, `failed` or
`skipped`. For a shell's web view, where a report is all there is to send back. The harness's
`patience` (0 to 1, default 1) scales how long a case waits for what should come.
