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
// Answers the image's own size (an SVG's width and height, a PNG's), for its aspect.
export async function rasterise(
  image: string,
  sizes: Size[],
  stamp: string
): Promise<{ width: number; height: number }> {
  const made = JSON.stringify({
    image: Bun.hash(readFileSync(image)).toString(),
    sizes,
  })
  if (existsSync(stamp) && sizes.every((size) => existsSync(size.path))) {
    const before = JSON.parse(readFileSync(stamp, 'utf8'))
    if (before.made === made) return before.size
  }
  for (const size of sizes) await mkdir(dirname(size.path), { recursive: true })
  const said = run([
    'swift',
    join(PKG, 'bin/raster.swift'),
    image,
    ...sizes.map((size) =>
      size.width != null
        ? `${size.path}:width:${Math.round(size.width)}`
        : `${size.path}:long:${Math.round(size.long!)}`
    ),
  ])
  const [, width, height] = /size ([0-9.]+) ([0-9.]+)/.exec(said) ?? []
  const size = { width: Number(width), height: Number(height) }
  await mkdir(dirname(stamp), { recursive: true })
  await writeFile(stamp, JSON.stringify({ made, size }))
  return size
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
  // Android's own colours (launch.android, where its look differs); values-night takes the dark
  // one, as the page does in dark mode.
  const colourOf = (night: boolean) =>
    (night ? launch?.android.darkBackground : launch?.android.background) ??
    '#ffffff'
  // Light by day, dark by night: the WebView tells the page prefers-color-scheme from the app's
  // theme (isLightTheme), not from the system, so a theme that is always light kept every page
  // light with the phone in dark mode (the owner's A17, 2026-12-04). values-night is the dark one.
  const theme = (
    splash: string,
    night = false
  ) => `<?xml version="1.0" encoding="utf-8"?>
<resources xmlns:tools="http://schemas.android.com/tools">
    <color name="launch_background">${colourOf(night)}</color>
    <style name="Shell" parent="${
      night
        ? 'android:Theme.Material.NoActionBar'
        : 'android:Theme.Material.Light.NoActionBar'
    }">
        <item name="android:windowBackground">@color/launch_background</item>
        <item name="android:windowLightStatusBar">${light(
          colourOf(night)
        )}</item>
        <item name="android:windowLightNavigationBar" tools:targetApi="27">${light(
          colourOf(night)
        )}</item>${splash}
    </style>
</resources>
`
  // The system's splash in the launch colour. With a launch image, no icon on it (Android would
  // stretch and mask the image into its circle, so the shell draws it a moment later instead);
  // without one, the app's icon, as every Android app opens.
  const splash = `
        <item name="android:windowSplashScreenBackground">@color/launch_background</item>${
          launch?.image
            ? `
        <item name="android:windowSplashScreenAnimatedIcon">@android:color/transparent</item>`
            : ''
        }`
  for (const night of [false, true]) {
    const values = night ? 'values-night' : 'values'
    await mkdir(join(dir, values), { recursive: true })
    await writeFile(join(dir, values, 'launch.xml'), theme('', night))
    if (launch) {
      await mkdir(join(dir, `${values}-v31`), { recursive: true })
      await writeFile(
        join(dir, `${values}-v31/launch.xml`),
        theme(splash, night)
      )
    }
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

// The iOS launch screen, into an app bundle: a storyboard compiled with ibtool (the
// `UILaunchScreen` dictionary can only centre an image at its own size: no contain or
// cover; spikes/location-apple.md, Q4) with the colour and `LaunchImage`, which the shell's
// overlay draws the same way (Splash.swift). False when the config has no launch screen.
// The launch colour as an asset catalog's named colour, light and dark, for iOS's launch
// storyboard: a storyboard's own colours can't follow dark mode. actool compiles it into the
// app's Assets.car beside the icon (bin/ios.ts). Null for an app with no launch screen.
export async function launchColours(
  app: App,
  dir: string
): Promise<string | null> {
  const launch = app.launch
  if (!launch) return null
  const catalog = join(dir, 'Launch.xcassets')
  const set = join(catalog, 'LaunchBackground.colorset')
  await mkdir(set, { recursive: true })
  const colour = (hex: string) => {
    const [red, green, blue] = rgb(hex).map((part) => part.toFixed(3))
    return {
      'color-space': 'srgb',
      components: { red, green, blue, alpha: '1.000' },
    }
  }
  await writeFile(
    join(catalog, 'Contents.json'),
    JSON.stringify({ info: { author: 'xcode', version: 1 } })
  )
  await writeFile(
    join(set, 'Contents.json'),
    JSON.stringify({
      colors: [
        { idiom: 'universal', color: colour(launch.background) },
        {
          idiom: 'universal',
          appearances: [{ appearance: 'luminosity', value: 'dark' }],
          color: colour(launch.darkBackground),
        },
      ],
      info: { author: 'xcode', version: 1 },
    })
  )
  return catalog
}

export async function iosLaunch(app: App, bundle: string): Promise<boolean> {
  const launch = app.launch
  if (!launch) return false
  const work = join(app.work, 'ios-launch')
  await mkdir(work, { recursive: true })
  let aspect = 1
  if (launch.image) {
    const sizes: Size[] =
      launch.fit === 'center'
        ? [
            {
              path: join(work, 'LaunchImage@2x.png'),
              width: launch.width! * 2,
            },
            {
              path: join(work, 'LaunchImage@3x.png'),
              width: launch.width! * 3,
            },
          ]
        : [{ path: join(work, 'LaunchImage@2x.png'), long: LAUNCH_LONG_SIDE }]
    const size = await rasterise(launch.image, sizes, join(work, '.made-from'))
    aspect = size.height / size.width
    for (const { path } of sizes)
      await Bun.write(join(bundle, path.split('/').at(-1)!), Bun.file(path))
  }
  const [r, g, b] = rgb(launch.background)
  const image = 'IMG-00-001'
  const view = 'Ze5-6b-2t3'
  const pin = (attribute: string, n: number) =>
    `<constraint firstItem="${image}" firstAttribute="${attribute}" secondItem="${view}" secondAttribute="${attribute}" id="pin-00-00${n}"/>`
  const width = launch.width ?? 200
  const own =
    launch.fit === 'center'
      ? `<constraint firstAttribute="width" constant="${width}" id="own-00-001"/><constraint firstAttribute="height" constant="${(
          width * aspect
        ).toFixed(2)}" id="own-00-002"/>`
      : ''
  const pins =
    launch.fit === 'center'
      ? pin('centerX', 1) + pin('centerY', 2)
      : pin('leading', 1) +
        pin('trailing', 2) +
        pin('top', 3) +
        pin('bottom', 4)
  const mode = launch.fit === 'cover' ? 'scaleAspectFill' : 'scaleAspectFit'
  const imageView = launch.image
    ? `<subviews>
                            <imageView clipsSubviews="YES" userInteractionEnabled="NO" contentMode="${mode}" image="LaunchImage" translatesAutoresizingMaskIntoConstraints="NO" id="${image}">
                                <rect key="frame" x="0" y="0" width="${width}" height="${Math.round(
        width * aspect
      )}"/>
                                <constraints>${own}</constraints>
                            </imageView>
                        </subviews>`
    : ''
  const storyboard = join(work, 'LaunchScreen.storyboard')
  await writeFile(
    storyboard,
    `<?xml version="1.0" encoding="UTF-8"?>
<document type="com.apple.InterfaceBuilder3.CocoaTouch.Storyboard.XIB" version="3.0" toolsVersion="23727" targetRuntime="iOS.CocoaTouch" propertyAccessControl="none" useAutolayout="YES" launchScreen="YES" useTraitCollections="YES" useSafeAreas="YES" colorMatched="YES" initialViewController="01J-lp-oVM">
    <device id="retina6_12" orientation="portrait" appearance="light"/>
    <dependencies>
        <plugIn identifier="com.apple.InterfaceBuilder.IBCocoaTouchPlugin" version="23721"/>
        <capability name="Named colors" minToolsVersion="9.0"/>
        <capability name="Safe area layout guides" minToolsVersion="9.0"/>
        <capability name="documents saved in the Xcode 8 format" minToolsVersion="8.0"/>
    </dependencies>
    <scenes>
        <scene sceneID="EHf-IW-A2E">
            <objects>
                <viewController id="01J-lp-oVM" sceneMemberID="viewController">
                    <view key="view" contentMode="scaleToFill" id="${view}">
                        <rect key="frame" x="0.0" y="0.0" width="393" height="852"/>
                        <autoresizingMask key="autoresizingMask" widthSizable="YES" heightSizable="YES"/>
                        ${imageView}
                        <viewLayoutGuide key="safeArea" id="6Tk-OE-BBY"/>
                        <color key="backgroundColor" name="LaunchBackground"/>
                        <constraints>${launch.image ? pins : ''}</constraints>
                    </view>
                </viewController>
                <placeholder placeholderIdentifier="IBFirstResponder" id="iYj-Kq-Ea1" userLabel="First Responder" sceneMemberID="firstResponder"/>
            </objects>
        </scene>
    </scenes>
    <resources>${
      launch.image
        ? `
        <image name="LaunchImage" width="${width}" height="${Math.round(
            width * aspect
          )}"/>`
        : ''
    }
        <namedColor name="LaunchBackground">
            <color red="${r}" green="${g}" blue="${b}" alpha="1" colorSpace="custom" customColorSpace="sRGB"/>
        </namedColor>
    </resources>
</document>
`
  )
  run([
    'xcrun',
    'ibtool',
    '--compile',
    join(bundle, 'LaunchScreen.storyboardc'),
    storyboard,
    '--target-device',
    'iphone',
    '--target-device',
    'ipad',
    '--minimum-deployment-target',
    '17.0',
  ])
  return true
}

// The Mac app's copy of the launch image, for the shell's overlay while the page loads (a
// Mac has no launch screen of its own).
export async function macLaunch(app: App, resources: string) {
  const launch = app.launch
  if (!launch?.image) return
  const path = join(app.work, 'mac-launch/LaunchImage@2x.png')
  await rasterise(
    launch.image,
    [
      launch.fit === 'center'
        ? { path, width: launch.width! * 2 }
        : { path, long: 2560 },
    ],
    join(app.work, 'mac-launch/.made-from')
  )
  await Bun.write(join(resources, 'LaunchImage@2x.png'), Bun.file(path))
}
