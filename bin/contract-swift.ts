// The contract suite inside the Swift WKWebView shell (see bin/contract-shell.ts).
import { resolve } from 'node:path'
import { runShellContract } from './contract-shell'

await runShellContract({
  name: 'swift',
  cwd: 'shells/swift',
  build: ['swift', 'build'],
  binary: '.build/debug/TosijsNativeShell',
  env: { TOSIJS_NATIVE_WEB: resolve('shells/hello/dist') },
})
