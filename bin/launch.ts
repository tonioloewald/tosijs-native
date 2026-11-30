/*
  The launch screen's image, drawn at the sizes a platform needs (bin/raster.swift), and the
  colour written as each platform writes one. The platform builds (bin/ios.ts, bin/mac.ts,
  bin/android-kotlin.ts) say which sizes and where they go.
*/
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { PKG, run } from './app'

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
