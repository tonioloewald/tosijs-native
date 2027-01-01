// What bin/launch.ts writes for Android's launch screen, read back: no device, no Android SDK.
import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig, launchScreen } from '../src/index.tjs'
import type { App } from './app'
import { androidLaunch, beside } from './launch'

const themes = async (background: string, launch?: Record<string, unknown>) => {
  const work = mkdtempSync(join(tmpdir(), 'tosijs-native-launch-'))
  const icon = { square: 'icon.svg', background }
  const app = {
    work,
    icon,
    launch: launchScreen(
      defineConfig({
        appId: 'com.example.app',
        name: 'App',
        products: [],
        achievements: [],
        targets: ['android'],
        icon,
        ...(launch && { launch }),
      })
    ),
  } as unknown as App
  const dir = await androidLaunch(app)
  const read = (values: string) => {
    const xml = readFileSync(join(dir, values, 'launch.xml'), 'utf8')
    const item = (name: string) =>
      new RegExp(`<item name="android:${name}"[^>]*>([^<]*)<`).exec(xml)?.[1]
    return {
      screen: /name="launch_background">([^<]*)</.exec(xml)?.[1],
      name: /name="launch_text">([^<]*)</.exec(xml)?.[1],
      icon: item('windowSplashScreenAnimatedIcon'),
      behind: item('windowSplashScreenIconBackgroundColor'),
      darkIcons: item('windowLightStatusBar'),
    }
  }
  const both = { light: read('values-v31'), dark: read('values-night-v31') }
  rmSync(work, { recursive: true })
  return both
}

test('the splash keeps the icon its size: its background is never exactly the screen colour', async () => {
  // Android drops an icon background that is the screen's, and draws the icon a fifth larger; the
  // shell's own view then made it jump (the defaults, 2027-01-01).
  for (const background of ['#ffffff', '#FFFFFF', '#1d3557', '#000000'])
    for (const look of Object.values(await themes(background))) {
      expect(look.icon).toBe('@mipmap/ic_launcher')
      expect(look.behind).toMatch(/^#[0-9a-f]{6}$/i)
      expect(look.behind?.toLowerCase()).not.toBe(look.screen?.toLowerCase())
    }
  // Only where they are the same: dark here, light there.
  const apart = await themes('#1d3557', {
    background: '#ffffff',
    darkBackground: '#1d3557',
  })
  expect([apart.light.behind, apart.dark.behind]).toEqual([
    '#1d3557',
    '#1d3556',
  ])
})

test('a colour beside another is one step of blue away', () => {
  expect(['#ffffff', '#000000', '#12ab10'].map(beside)).toEqual([
    '#fffffe',
    '#000001',
    '#12ab0f',
  ])
})

test('the status bar is black where the name is, and a launch with no icon has none', async () => {
  const { light, dark } = await themes('#ff6600', { darkBackground: '#101014' })
  expect([light.name, light.darkIcons]).toEqual(['#000000', 'true'])
  expect([dark.name, dark.darkIcons]).toEqual(['#ffffff', 'false'])
  const bare = await themes('#ffffff', { image: false })
  expect(bare.light.icon).toBe('@android:color/transparent')
})
