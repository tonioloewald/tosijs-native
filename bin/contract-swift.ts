// The contract suite inside the Swift WKWebView shell on macOS (see bin/contract-shell.ts):
// the unbundled debug binary, pointed at the hello app's staged web build.
import { join } from 'node:path'
import { PKG } from './app'
import { build, runShellContract } from './contract-shell'

const DIR = join(PKG, 'shells/swift')
await runShellContract({
  name: 'swift',
  build: () => build(['swift', 'build'], DIR),
  launch: () => [join(DIR, '.build/debug/TosijsNativeShell')],
  env: (hello) => ({ TOSIJS_NATIVE_WEB: hello.staged }),
})
