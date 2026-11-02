// The contract suite inside the Swift WKWebView shell on macOS (see bin/contract-shell.ts).
import { resolve } from 'node:path'
import { build, runShellContract } from './contract-shell'

await runShellContract({
  name: 'swift',
  build: () => build(['swift', 'build'], 'shells/swift'),
  launch: [resolve('shells/swift/.build/debug/TosijsNativeShell')],
  env: { TOSIJS_NATIVE_WEB: resolve('shells/hello/dist') },
})
