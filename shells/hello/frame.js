// Loaded in a frame by the hello page's shell checks: tries to reach the bridge from inside
// a frame, and tells the page what happened. A shell must refuse it.
const say = (what) => parent.postMessage(`frame:${what}`, '*')
const swift = globalThis.webkit?.messageHandlers?.tosijsNative
const tauri = globalThis.__TAURI__?.core ?? globalThis.__TAURI_INTERNALS__
if (swift) {
  swift.postMessage({ method: 'info', args: {} }).then(
    () => say('answered'),
    () => say('refused')
  )
} else if (tauri && typeof tauri.invoke === 'function') {
  tauri.invoke('bridge', { method: 'info', args: {} }).then(
    () => say('answered'),
    () => say('refused')
  )
} else {
  say('no-bridge')
}
