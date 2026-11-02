// The contract suite inside the Tauri shell (see bin/contract-shell.ts).
import { resolve } from 'node:path'
import { build, runShellContract } from './contract-shell'

// CARGO_TARGET_DIR keeps a Linux container's build apart from the Mac's (bin/linux.ts)
const target = process.env.CARGO_TARGET_DIR ?? 'shells/tauri/target'

await runShellContract({
  name: 'tauri',
  build: () => build(['cargo', 'build'], 'shells/tauri'),
  launch: [resolve(target, 'debug/tosijs-native-shell')],
})
