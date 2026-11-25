/*
  What the Tauri shell is compiled with for an app, beyond shells/tauri/tauri.conf.json: the
  policy its pages are served with, made from the app's config like every other shell's.
  Tauri merges the TAURI_CONFIG environment variable into its config when it compiles, so
  every build of the shell sets it:

    TAURI_CONFIG="$(bun bin/tauri-config.ts)" cargo build     # the hello app's

  The rest of an app (its id, name, icons, web build) is still tauri.conf.json's, which is
  the hello app's: the Tauri shell is not yet built from any app's config (#4246).
*/
import { api, type App } from './app'

// Tauri's own bridge talks to the page over these, on top of what the config allows.
const TAURI_CONNECT = 'ipc: http://ipc.localhost'

export async function tauriConfig(app: App): Promise<string> {
  const { contentSecurityPolicy } = await api()
  return JSON.stringify({
    app: {
      security: {
        csp: contentSecurityPolicy(app.config, { connect: TAURI_CONNECT }),
      },
    },
  })
}

if (import.meta.main) {
  const { helloApp } = await import('./hello')
  console.log(await tauriConfig(await helloApp()))
}
