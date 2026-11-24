/*
  Builds the Swift shell as a release .app (shells/swift/build/), with the hello page in
  Contents/Resources/web. Signed ad hoc: Developer ID signing and notarisation are the
  release pipeline's job (see PLAN.md and deployment.md "Tauri desktop apps").
*/
import { cp, mkdir, rm, writeFile } from 'node:fs/promises'
import { buildHello } from './hello'
import { ICON_NAME, verifyAppIcon } from './icons'
import { assertNoTestStore } from './ios'

const dir = 'shells/swift'
const app = `${dir}/build/tosijs-native hello.app`
const run = (cmd: string[], cwd = '.') => {
  const result = Bun.spawnSync(cmd, {
    cwd,
    stdout: 'inherit',
    stderr: 'inherit',
  })
  if (result.exitCode !== 0) process.exit(result.exitCode ?? 1)
}

await buildHello()
run(['swift', 'build', '-c', 'release'], dir)

await rm(app, { recursive: true, force: true })
await mkdir(`${app}/Contents/MacOS`, { recursive: true })
await cp(
  `${dir}/.build/release/TosijsNativeShell`,
  `${app}/Contents/MacOS/TosijsNativeShell`
)
await cp('shells/hello/dist', `${app}/Contents/Resources/web`, {
  recursive: true,
})
await cp('shells/tauri/icons/icon.icns', `${app}/Contents/Resources/icon.icns`)
await cp(
  'shells/tauri/icons/Assets.car',
  `${app}/Contents/Resources/Assets.car`
)
await writeFile(
  `${app}/Contents/Info.plist`,
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>TosijsNativeShell</string>
  <key>CFBundleIdentifier</key><string>net.tosijs.native-hello</string>
  <key>CFBundleName</key><string>tosijs-native hello</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundleIconName</key><string>${ICON_NAME}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.0.0</string>
  <key>CFBundleVersion</key><string>0.0.0</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
`
)
run(['codesign', '--force', '--sign', '-', app])
verifyAppIcon(app)
// Nothing of the debug test store (StoreKitTest, a .storekit file) may be in here.
assertNoTestStore(app, `${app}/Contents/MacOS/TosijsNativeShell`)
console.log(`built ${app}`)
