/*
  Every app icon, from two sources in shells/icon/:

  - AppIcon.icon: the macOS 26 layered ("Liquid Glass") icon, an Icon Composer bundle
    (open it in Icon Composer to edit). `actool` compiles it to Assets.car. Its layer SVGs
    are on a 1024-point canvas; a 24-point SVG draws as a dot.
  - app-icon.svg: a full-bleed square for everything else (`tauri icon`: .icns for macOS
    before 26, .ico, iOS, Android, PNGs). Never a pre-rounded icon: every OS masks it.

  Android's adaptive icon is built from the .icon's layers too: the background layer
  behind, the chip and owl scaled into the safe zone in front (`androidAdaptive()`). The
  launcher masks the outer third away, so the full-bleed square would be cropped.

  The traps this guards against (both found in shipping apps, 2026-10-31):
  - actool names the icon after the .icon FILE, not --app-icon. So the bundle is named
    AppIcon.icon, matching CFBundleIconName = AppIcon, and this script checks the
    compiled name.
  - macOS reads Contents/Resources/Assets.car, not a subfolder. `verifyAppIcon()` checks a
    built .app.
*/
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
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

// Android shows the middle 72dp of a 108dp adaptive layer at most (66%), less under a
// circle mask, so the foreground art is scaled into it.
const ANDROID_SAFE_SCALE = 0.62

// One SVG of the .icon's layers (24-unit viewBox, 1024 canvas), scaled about the centre,
// with each layer's ids prefixed so their gradients can't collide.
const layersSvg = (layers: string[], scale: number) => {
  const body = layers
    .map((layer) => {
      const svg = readFileSync(join(ICON, 'Assets', `${layer}.svg`), 'utf8')
      const inner = svg.slice(
        svg.indexOf('>', svg.indexOf('<svg')) + 1,
        svg.lastIndexOf('</svg>')
      )
      return inner
        .replace(/id="([^"]+)"/g, `id="${layer}-$1"`)
        .replace(/url\(#([^)]+)\)/g, `url(#${layer}-$1)`)
        .replace(/href="#([^"]+)"/g, `href="#${layer}-$1"`)
    })
    .join('\n')
  return `<svg width="1024" height="1024" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><g transform="translate(12 12) scale(${scale}) translate(-12 -12)">${body}</g></svg>`
}

// The adaptive launcher icon: background and foreground PNGs at every density, rendered by
// `tauri icon`, and the adaptive-icon XML naming them.
function androidAdaptive() {
  const tmp = mkdtempSync(join(tmpdir(), 'android-icon-'))
  const render = (name: string, svg: string) => {
    writeFileSync(join(tmp, `${name}.svg`), svg)
    run(
      [resolve('node_modules/.bin/tauri'), 'icon', `${name}.svg`, '-o', name],
      tmp
    )
    return join(tmp, name, 'android')
  }
  const front = render('front', layersSvg(['chip', 'owl'], ANDROID_SAFE_SCALE))
  const back = render('back', layersSvg(['background'], 1))
  const res = join(OUT, 'android')
  for (const dir of readdirSync(front).filter(
    (d) => d.startsWith('mipmap-') && !d.includes('anydpi')
  )) {
    cpSync(
      join(front, dir, 'ic_launcher_foreground.png'),
      join(res, dir, 'ic_launcher_foreground.png')
    )
    cpSync(
      join(back, dir, 'ic_launcher_foreground.png'),
      join(res, dir, 'ic_launcher_background.png')
    )
  }
  const adaptive = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
  <background android:drawable="@mipmap/ic_launcher_background"/>
  <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
`
  for (const name of ['ic_launcher.xml', 'ic_launcher_round.xml'])
    writeFileSync(join(res, 'mipmap-anydpi-v26', name), adaptive)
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
  androidAdaptive()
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
