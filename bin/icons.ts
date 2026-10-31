/*
  Every app icon, from two sources in shells/icon/:

  - AppIcon.icon: the macOS 26 layered ("Liquid Glass") icon, an Icon Composer bundle
    (open it in Icon Composer to edit). `actool` compiles it to Assets.car. Its layer SVGs
    are on a 1024-point canvas; a 24-point SVG draws as a dot.
  - app-icon.svg: a full-bleed square for everything else (`tauri icon`: .icns for macOS
    before 26, .ico, iOS, Android, PNGs). Never a pre-rounded icon: every OS masks it.

  The traps this guards against (both found in shipping apps, 2026-10-31):
  - actool names the icon after the .icon FILE, not --app-icon. So the bundle is named
    AppIcon.icon, matching CFBundleIconName = AppIcon, and this script checks the
    compiled name.
  - macOS reads Contents/Resources/Assets.car, not a subfolder. `verifyAppIcon()` checks a
    built .app.
*/
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// Absolute: actool resolves relative paths against $PWD, which a parent may leave stale.
const ICON = resolve('shells/icon/AppIcon.icon')
const OUT = resolve('shells/tauri/icons')
export const ICON_NAME = 'AppIcon'

const run = (cmd: string[], cwd = '.') => {
  const r = Bun.spawnSync(cmd, { cwd, stdout: 'pipe', stderr: 'pipe' })
  if (r.exitCode !== 0) {
    throw new Error(`${cmd[0]} failed:\n${r.stdout}${r.stderr}`)
  }
  return r.stdout.toString()
}

// The icon names a compiled Assets.car holds (IconGroup assets).
const carIconNames = (car: string) => {
  const info = JSON.parse(run(['xcrun', 'assetutil', '--info', car]))
  return new Set<string>(
    info
      .filter((a: any) => a.AssetType === 'IconGroup')
      .map((a: any) => a.Name.split('/')[0])
  )
}

export function buildIcons() {
  run(
    [
      '../../node_modules/.bin/tauri',
      'icon',
      '../icon/app-icon.svg',
      '-o',
      'icons',
    ],
    'shells/tauri'
  )
  run([
    'xcrun',
    'actool',
    ICON,
    '--compile',
    OUT,
    '--output-partial-info-plist',
    join(mkdtempSync(join(tmpdir(), 'actool-')), 'partial.plist'),
    '--app-icon',
    ICON_NAME,
    '--include-all-app-icons',
    '--enable-on-demand-resources',
    'NO',
    '--target-device',
    'mac',
    '--platform',
    'macosx',
    '--minimum-deployment-target',
    '26.0',
  ])
  // actool also writes a flat AppIcon.icns; the layered icon is the car, the legacy one
  // is tauri's icon.icns.
  run(['rm', '-f', `${OUT}/${ICON_NAME}.icns`])
  const names = carIconNames(`${OUT}/Assets.car`)
  if (!names.has(ICON_NAME)) {
    throw new Error(
      `Assets.car names its icon ${[...names].join(', ')}, not ${ICON_NAME}`
    )
  }
}

// A built .app shows the layered icon only if all three line up.
export function verifyAppIcon(app: string) {
  const car = `${app}/Contents/Resources/Assets.car`
  if (!existsSync(car))
    throw new Error(`${app}: no Contents/Resources/Assets.car`)
  const name = run([
    'plutil',
    '-extract',
    'CFBundleIconName',
    'raw',
    `${app}/Contents/Info.plist`,
  ]).trim()
  if (name !== ICON_NAME)
    throw new Error(`${app}: CFBundleIconName is "${name}", not ${ICON_NAME}`)
  if (!carIconNames(car).has(name))
    throw new Error(`${app}: Assets.car has no icon named ${name}`)
}

if (import.meta.main) {
  buildIcons()
  console.log(`icons: ${OUT} (legacy set, and Assets.car with ${ICON_NAME})`)
  for (const app of process.argv.slice(2)) {
    verifyAppIcon(app)
    console.log(`✓ ${app} shows the layered icon`)
  }
}
