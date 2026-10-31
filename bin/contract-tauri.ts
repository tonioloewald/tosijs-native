// The contract suite inside the Tauri shell (see bin/contract-shell.ts).
import { runShellContract } from './contract-shell'

await runShellContract({
  name: 'tauri',
  cwd: 'shells/tauri',
  build: ['cargo', 'build'],
  binary: 'target/debug/tosijs-native-shell',
})
