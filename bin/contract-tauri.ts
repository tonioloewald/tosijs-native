// The contract suite inside the Tauri shell (see bin/contract-shell.ts). tauri.conf.json
// names the hello app's staged web build as the page it embeds.
import { join, resolve } from 'node:path'
import { PKG } from './app'
import { build, runShellContract } from './contract-shell'

// CARGO_TARGET_DIR keeps a Linux container's build apart from the Mac's (bin/linux.ts)
const target = process.env.CARGO_TARGET_DIR ?? join(PKG, 'shells/tauri/target')

await runShellContract({
  name: 'tauri',
  build: () => build(['cargo', 'build'], join(PKG, 'shells/tauri')),
  launch: () => [resolve(target, 'debug/tosijs-native-shell')],
})
