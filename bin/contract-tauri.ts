// The contract suite inside the Tauri shell (see bin/contract-shell.ts).
import { runShellContract } from './contract-shell'

await runShellContract({
  name: 'tauri',
  cwd: 'shells/tauri',
  build: ['cargo', 'build'],
  // CARGO_TARGET_DIR keeps a Linux container's build apart from the Mac's (bin/linux.ts)
  binary: `${
    process.env.CARGO_TARGET_DIR ?? 'target'
  }/debug/tosijs-native-shell`,
})
