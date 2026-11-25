/*
  Every app icon, from the two sources an app's config names (`icon`):

  - `layered`: an Icon Composer bundle (`.icon`), the macOS 26 layered ("Liquid Glass")
    icon. `actool` compiles it to Assets.car. Its layer SVGs are on a 1024-point canvas; a
    24-point SVG draws as a dot. Optional.
  - `square`: a full-bleed square for everything else (`tauri icon`: .icns for macOS before
    26, .ico, iOS, Android, PNGs). Never a pre-rounded icon: every OS masks it.

  Android's adaptive icon shows the middle two thirds of each layer at most, so a full-bleed
  square would be cropped. With a layered icon it is built from the layers: the bundle's
  last group behind, the others scaled into the safe zone in front. Without one, the whole
  square is scaled into the safe zone over the config's `background` colour.

    bun run icons    # the hello app's icons, into shells/tauri/icons (the Tauri shell's own)

  The traps this guards against (both found in shipping apps, 2026-10-31):
  - actool names the icon after the .icon FILE, not --app-icon. So the icon's name is the
    bundle's file name, and this script checks the compiled name.
  - macOS reads Contents/Resources/Assets.car, not a subfolder. `verifyAppIcon()` checks a
    built .app.
*/
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { PKG, run, type App } from './app'

export type Icons = {
  /** the folder holding all of this */
  dir: string
  /** the icon's name in a compiled asset catalog */
  name: string
  /** the Icon Composer bundle, when the app has one */
  layered?: string
  /** the icon for macOS before 26 */
  icns: string
  /** the layered icon compiled for macOS, when the app has one */
  car?: string
  /** Android resources: the launcher's mipmaps */
  android: string
  /** the square at 1024 pixels, opaque */
  png1024: string
}

// The CLI that rasterises: @tauri-apps/cli, beside this package or hoisted above it.
export function tauriCli(): string {
  for (const dir of [join(PKG, 'node_modules'), dirname(PKG)]) {
    const bin = join(dir, '.bin/tauri')
    if (existsSync(bin)) return bin
  }
  throw new Error('tosijs-native: @tauri-apps/cli is not installed')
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

// An image as an element of a 1024-unit SVG. An SVG keeps its own viewBox and has its ids
// prefixed, so two layers' gradients cannot collide; a PNG is embedded whole.
function embedded(file: string, prefix: string): string {
  if (!file.toLowerCase().endsWith('.svg')) {
    const data = readFileSync(file).toString('base64')
    return `<image width="1024" height="1024" xlink:href="data:image/png;base64,${data}"/>`
  }
  const svg = readFileSync(file, 'utf8')
  const start = svg.indexOf('<svg')
  const end = svg.indexOf('>', start)
  if (start < 0 || end < 0) throw new Error(`${file} is not an SVG`)
  let tag = svg.slice(start, end)
  const size = (name: string) =>
    new RegExp(`\\s${name}="([0-9.]+)[a-z]*"`).exec(tag)?.[1]
  // Without a viewBox, the size it was drawn at is its coordinate system.
  if (!/\sviewBox=/.test(tag) && size('width') && size('height'))
    tag += ` viewBox="0 0 ${size('width')} ${size('height')}"`
  tag = tag.replace(/\s(x|y|width|height)="[^"]*"/g, '')
  const inner = svg
    .slice(end + 1, svg.lastIndexOf('</svg>'))
    .replace(/id="([^"]+)"/g, `id="${prefix}-$1"`)
    .replace(/url\(#([^)]+)\)/g, `url(#${prefix}-$1)`)
    .replace(/href="#([^"]+)"/g, `href="#${prefix}-$1"`)
  return `${tag} width="1024" height="1024">${inner}</svg>`
}

// One 1024-pixel SVG of some images, back to front, scaled about the centre.
const composed = (files: string[], scale: number) =>
  `<svg width="1024" height="1024" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><g transform="translate(512 512) scale(${scale}) translate(-512 -512)">${files
    .map((file, index) => embedded(file, `layer${index}`))
    .join('\n')}</g></svg>`

// The layers of an Icon Composer bundle as files, back to front, split into what goes
// behind (the last group) and in front; null when it cannot be read that way (one group,
// or a layer that is not an SVG), and the square is used instead.
function layers(bundle: string): { back: string[]; front: string[] } | null {
  const { groups } = JSON.parse(readFileSync(join(bundle, 'icon.json'), 'utf8'))
  if (!Array.isArray(groups) || groups.length < 2) return null
  // icon.json lists groups, and a group's layers, front to back.
  const files = (group: any): string[] =>
    [...(group.layers ?? [])]
      .reverse()
      .map((layer: any) => join(bundle, 'Assets', layer['image-name']))
  const back = files(groups.at(-1))
  const front = groups.slice(0, -1).reverse().flatMap(files)
  const all = [...back, ...front]
  if (
    all.length === 0 ||
    all.some((f) => !f.endsWith('.svg') || !existsSync(f))
  )
    return null
  return { back, front }
}

// The adaptive launcher icon: background and foreground PNGs at every density, rendered by
// `tauri icon`, and the adaptive-icon XML naming them.
function androidAdaptive(icon: App['icon'], res: string) {
  const tmp = mkdtempSync(join(tmpdir(), 'android-icon-'))
  const render = (name: string, svg: string) => {
    writeFileSync(join(tmp, `${name}.svg`), svg)
    run([tauriCli(), 'icon', `${name}.svg`, '-o', name], { cwd: tmp })
    return join(tmp, name, 'android')
  }
  const split = icon.layered ? layers(icon.layered) : null
  const front = render(
    'front',
    composed(split ? split.front : [icon.square], ANDROID_SAFE_SCALE)
  )
  const back = split ? render('back', composed(split.back, 1)) : null
  for (const dir of readdirSync(front).filter(
    (d) => d.startsWith('mipmap-') && !d.includes('anydpi')
  )) {
    cpSync(
      join(front, dir, 'ic_launcher_foreground.png'),
      join(res, dir, 'ic_launcher_foreground.png')
    )
    if (back)
      cpSync(
        join(back, dir, 'ic_launcher_foreground.png'),
        join(res, dir, 'ic_launcher_background.png')
      )
  }
  const adaptive = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
  <background android:drawable="${
    back ? '@mipmap/ic_launcher_background' : '@color/ic_launcher_background'
  }"/>
  <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
`
  for (const name of ['ic_launcher.xml', 'ic_launcher_round.xml'])
    writeFileSync(join(res, 'mipmap-anydpi-v26', name), adaptive)
  writeFileSync(
    join(res, 'values/ic_launcher_background.xml'),
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
  <color name="ic_launcher_background">${icon.background}</color>
</resources>
`
  )
  rmSync(tmp, { recursive: true, force: true })
}

// Every file under a path, with its bytes, into a hash: what the icons were made from.
function fingerprint(icon: App['icon']): string {
  const hash = createHash('sha256').update(`v2 ${icon.background}\n`)
  const add = (path: string) => {
    if (statSync(path).isDirectory())
      for (const entry of readdirSync(path).sort()) add(join(path, entry))
    else hash.update(path).update(readFileSync(path))
  }
  add(icon.square)
  if (icon.layered) add(icon.layered)
  // This script decides what is made, so a change to it makes them again.
  hash.update(readFileSync(import.meta.path))
  return hash.digest('hex')
}

// Makes the icons into `out`, unless they were already made there from the same sources.
export function buildIcons(icon: App['icon'], out: string): Icons {
  const name = icon.layered ? basename(icon.layered, '.icon') : 'AppIcon'
  const icons: Icons = {
    dir: out,
    name,
    layered: icon.layered,
    icns: join(out, 'icon.icns'),
    car: icon.layered ? join(out, 'Assets.car') : undefined,
    android: join(out, 'android'),
    png1024: join(out, 'ios/AppIcon-512@2x.png'),
  }
  const stamp = join(out, '.made-from')
  const made = fingerprint(icon)
  if (existsSync(stamp) && readFileSync(stamp, 'utf8') === made) return icons

  mkdirSync(out, { recursive: true })
  rmSync(stamp, { force: true })
  // `tauri icon` reads a manifest: the square, and the colour behind it where a platform
  // allows no transparency.
  const tmp = mkdtempSync(join(tmpdir(), 'icon-'))
  const square = join(tmp, basename(icon.square))
  cpSync(icon.square, square)
  writeFileSync(
    join(tmp, 'icon.json'),
    JSON.stringify({ default: basename(square), bg_color: icon.background })
  )
  run([tauriCli(), 'icon', join(tmp, 'icon.json'), '-o', out])
  rmSync(tmp, { recursive: true, force: true })
  androidAdaptive(icon, icons.android)
  if (icon.layered) {
    run([
      'xcrun',
      'actool',
      icon.layered,
      '--compile',
      out,
      '--output-partial-info-plist',
      join(mkdtempSync(join(tmpdir(), 'actool-')), 'partial.plist'),
      '--app-icon',
      name,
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
    // actool also writes a flat <name>.icns; the layered icon is the car, the legacy one
    // is tauri's icon.icns.
    rmSync(join(out, `${name}.icns`), { force: true })
    const names = carIconNames(icons.car!)
    if (!names.has(name)) {
      throw new Error(
        `Assets.car names its icon ${[...names].join(', ')}, not ${name}`
      )
    }
  }
  writeFileSync(stamp, made)
  return icons
}

// An app's icons, made once into its work folder.
export const appIcons = (app: App) =>
  buildIcons(app.icon, join(app.work, 'icons'))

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
  if (!carIconNames(car).has(name))
    throw new Error(`${app}: Assets.car has no icon named ${name}`)
}

if (import.meta.main) {
  // The Tauri shell's own icons (tauri.conf.json names them) are the hello app's.
  const out = join(PKG, 'shells/tauri/icons')
  const icons = buildIcons(
    {
      square: join(PKG, 'shells/icon/app-icon.svg'),
      layered: join(PKG, 'shells/icon/AppIcon.icon'),
      background: '#ffffff',
    },
    out
  )
  console.log(`icons: ${out} (legacy set, and Assets.car with ${icons.name})`)
  for (const app of process.argv.slice(2)) {
    verifyAppIcon(app)
    console.log(`✓ ${app} shows the layered icon`)
  }
}
