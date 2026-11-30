/*
  The launch screen's image, drawn at the sizes a platform needs (bin/raster.swift), and the
  colour written as each platform writes one. The platform builds (bin/ios.ts, bin/mac.ts,
  bin/android-kotlin.ts) say which sizes and where they go.
*/
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { PKG, run, type App } from './app'

export type Size = { path: string; width?: number; long?: number }

// Draws `image` at each size, unless the same image was already drawn at the same sizes.
export async function rasterise(image: string, sizes: Size[], stamp: string) {
  const made = JSON.stringify({
    image: Bun.hash(readFileSync(image)).toString(),
    sizes,
  })
  if (
    existsSync(stamp) &&
    readFileSync(stamp, 'utf8') === made &&
    sizes.every((size) => existsSync(size.path))
  )
    return
  for (const size of sizes) await mkdir(dirname(size.path), { recursive: true })
  run([
    'swift',
    join(PKG, 'bin/raster.swift'),
    image,
    ...sizes.map((size) =>
      size.width != null
        ? `${size.path}:width:${Math.round(size.width)}`
        : `${size.path}:long:${Math.round(size.long!)}`
    ),
  ])
  await mkdir(dirname(stamp), { recursive: true })
  await writeFile(stamp, made)
}

// `#rrggbb` as three numbers from 0 to 1.
export const rgb = (hex: string) =>
  [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)

// The longest side a launch image needs when it is scaled to the screen (contain, cover):
// the largest iPad's long side in pixels.
export const LAUNCH_LONG_SIDE = 2752

// Whether dark icons read on this colour (the status bar's, over the launch screen).
export const light = (hex: string) => {
  const [r, g, b] = rgb(hex)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5
}

// A PNG of one transparent pixel: the launch image of an app that has none, so the shell
// can always name the resource.
const NOTHING = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
  ),
  (c) => c.charCodeAt(0)
)

// The launch screen as Android resources, for the Kotlin shell (-Ptosijs.launch): the
// colour, the theme that shows it (from Android 12 the system's splash with only the colour:
// an image as its icon is stretched and masked to a circle, spikes/location-android.md), and
// the image the shell draws over the web view until the page is ready. With no launch screen
// in the config the theme is today's: a white window, and the system's own splash with the
// app's icon.
export async function androidLaunch(app: App): Promise<string> {
  const dir = join(app.work, 'android-launch')
  await rm(dir, { recursive: true, force: true })
  const launch = app.launch
  const background = launch?.background ?? '#ffffff'
  const theme = (splash: string) => `<?xml version="1.0" encoding="utf-8"?>
<resources xmlns:tools="http://schemas.android.com/tools">
    <color name="launch_background">${background}</color>
    <style name="Shell" parent="android:Theme.Material.Light.NoActionBar">
        <item name="android:windowBackground">@color/launch_background</item>
        <item name="android:windowLightStatusBar">${light(background)}</item>
        <item name="android:windowLightNavigationBar" tools:targetApi="27">${light(
          background
        )}</item>${splash}
    </style>
</resources>
`
  await mkdir(join(dir, 'values'), { recursive: true })
  await writeFile(join(dir, 'values/launch.xml'), theme(''))
  if (launch) {
    await mkdir(join(dir, 'values-v31'), { recursive: true })
    await writeFile(
      join(dir, 'values-v31/launch.xml'),
      theme(`
        <item name="android:windowSplashScreenBackground">@color/launch_background</item>
        <item name="android:windowSplashScreenAnimatedIcon">@android:color/transparent</item>`)
    )
  }
  const image = join(dir, 'drawable-nodpi/launch_image.png')
  await mkdir(dirname(image), { recursive: true })
  if (launch?.image) {
    // One image, drawn by the shell at its size: four pixels a point for `center` (the
    // densest screens), else big enough to fill a phone's screen.
    await rasterise(
      launch.image,
      [
        launch.fit === 'center'
          ? { path: image, width: launch.width! * 4 }
          : { path: image, long: 2048 },
      ],
      join(app.work, 'android-launch.made-from')
    )
  } else {
    await writeFile(image, NOTHING)
  }
  return dir
}
