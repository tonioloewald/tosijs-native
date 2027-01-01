/*
  One description of an app, read from its `tosijs-native.config.ts`: what every shell's
  build is given. Nothing about an app is written down anywhere else, so the hello app
  (shells/hello) is built exactly as a consumer's app is.

  An app's folder holds its config and its web build. Builds go to `native/` beside them:

    native/<target>/…   what was built (an .app, an .apk)
    native/work/…       intermediates: the staged web build, icons, compiler caches

  The package's own folders are only read, so it builds the same from node_modules.
*/
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { cp, mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'

// The package's root: the shells and their build scripts are found from here, never from
// the working directory.
export const PKG = resolve(import.meta.dir, '..')

type Orientation = 'any' | 'portrait' | 'landscape'
// The config's orientation, phone and tablet apart: one value holds both, and a side left out
// turns ('any').
export function orientationOf(
  orientation?:
    | Orientation
    | { phone?: Orientation; tablet?: Orientation }
    | null
): { phone: Orientation; tablet: Orientation } {
  if (orientation == null) return { phone: 'any', tablet: 'any' }
  if (typeof orientation === 'string')
    return { phone: orientation, tablet: orientation }
  return {
    phone: orientation.phone ?? 'any',
    tablet: orientation.tablet ?? 'any',
  }
}

// The shell's copy of the app's config: a file in the bundle that the page cannot change,
// and the only place a shell reads what it may do.
export const SHELL_CONFIG = 'tosijs-native.config.json'

const CONFIG_FILES = [
  'tosijs-native.config.ts',
  'tosijs-native.config.js',
  'tosijs-native.config.mjs',
  'tosijs-native.config.tjs',
]

type LaunchColours = {
  background: string
  darkBackground: string
  text: string
  darkText: string
}
export type App = {
  /** the folder holding the config */
  dir: string
  /** the config, as `defineConfig` returned it */
  config: any
  /** what the shell is given: `shellConfig(config)` */
  shell: {
    appId: string
    name: string
    products: string[]
    achievements: string[]
    capabilities: Record<string, any>
  }
  id: string
  /** the id as Android writes it: no `-` */
  androidId: string
  name: string
  shortName: string
  /** three numbers */
  version: string
  /** one number that only goes up with the version, for the stores' build numbers */
  build: number
  /** the web build, absolute */
  web: string
  icon: { square: string; layered?: string; background: string }
  /** true when the config named no icon and the package's placeholder is used */
  placeholderIcon: boolean
  /** the app's languages, its own first; none when the config leaves them out */
  languages: string[]
  /** what each language is shown for a permission, by capability, where there is more than one */
  reasons: Record<string, Record<string, string>>
  /** how a phone and a tablet may each be held (the config's one value holds both) */
  orientation: { phone: Orientation; tablet: Orientation }
  /** App Store Connect's export-compliance answer; null when the config leaves it out */
  usesNonExemptEncryption: boolean | null
  /** the launch screen, its image absolute; `name`: drawn under the icon, where there is no image */
  launch: LaunchColours & {
    android: LaunchColours
    image: string | null
    fit: 'center' | 'contain' | 'cover' | null
    width: number | null
    name: string | null
  }
  work: string
  out: string
}

export const run = (
  cmd: string[],
  options: { cwd?: string; env?: any } = {}
) => {
  const r = Bun.spawnSync(cmd, { ...options, stdout: 'pipe', stderr: 'pipe' })
  if (r.exitCode !== 0)
    throw new Error(`${cmd.join(' ')}\n${r.stdout}${r.stderr}`)
  return r.stdout.toString()
}

// The package's own API (config checks, `shellConfig`). In a checkout the bundle is built
// first, so a change in src/ is never missed; an installed package ships it built.
let loaded: Promise<any> | null = null
export const api = () =>
  (loaded ??= (async () => {
    if (existsSync(join(PKG, '.git')))
      run(['bun', 'bin/build.ts'], { cwd: PKG })
    return import(join(PKG, 'dist/index.js'))
  })())

/*
  An example's own web build (examples/<name>/build.ts), after making dist/ current. The examples
  import tosijs-native/controls and /look, which resolve to dist/, so building one before the
  library let its checks pass on stale controls (the 0.7.0 review). Every script that builds an
  example goes through here (bin/scripts.test.ts).
*/
export async function buildExample(dir: string) {
  await api()
  run(['bun', join(dir, 'build.ts')], { cwd: dir })
}

// The version in the nearest package.json at or above `dir`.
function packageVersion(dir: string): string | null {
  for (let at = dir; ; at = dirname(at)) {
    const file = join(at, 'package.json')
    if (existsSync(file)) {
      const { version } = JSON.parse(readFileSync(file, 'utf8'))
      if (typeof version === 'string') return version
    }
    if (dirname(at) === at) return null
  }
}

/*
  An app that installs this package from a folder (`"tosijs-native": "file:../tosijs-native"`)
  gets a copy, made at its last `bun install`. A build from that copy uses the shells as they
  were then, and succeeds: a feature added since is silently not in the app (an app's
  iPhone build once lacked the status-bar tap that way). So a build run from such a
  copy is refused, saying how to link the folder instead; a linked package is the folder itself.
  `pkg` is this package's root, as the build runs it.
*/
export function staleCopy(dir: string, pkg = PKG): string | null {
  const manifest = join(dir, 'package.json')
  if (!existsSync(manifest)) return null
  const { dependencies = {}, devDependencies = {} } = JSON.parse(
    readFileSync(manifest, 'utf8')
  )
  const spec = dependencies['tosijs-native'] ?? devDependencies['tosijs-native']
  if (typeof spec !== 'string' || !spec.startsWith('file:')) return null
  const source = resolve(dir, spec.slice('file:'.length))
  if (!existsSync(source) || realpathSync(source) === realpathSync(pkg))
    return null
  return (
    `${manifest} installs tosijs-native from "${spec}", which is copied at each bun install, ` +
    `so this build would use that copy, not ${source} as it is now. Link the folder instead: ` +
    `run \`bun link\` in ${source}, then \`bun link tosijs-native\` in ${dir}.`
  )
}

export async function loadApp(dir = '.'): Promise<App> {
  dir = resolve(dir)
  const stale = staleCopy(dir)
  if (stale) throw new Error(stale)
  const file = CONFIG_FILES.map((name) => join(dir, name)).find(existsSync)
  if (!file) throw new Error(`no ${CONFIG_FILES[0]} in ${dir}`)
  const { configProblems, shellConfig, launchScreen, permissionReasons } =
    await api()
  const config = (await import(file)).default
  if (config == null || typeof config !== 'object')
    throw new Error(`${file} must export its config as the default export`)
  const problems = configProblems(config)
  if (!Array.isArray(problems))
    throw new Error(`${file}: ${problems?.message ?? 'not a config'}`)
  if (problems.length > 0) throw new Error(`${file}: ${problems.join('; ')}`)

  const given = config.version ?? packageVersion(dir)
  const numbers = /^(\d+)\.(\d+)\.(\d+)/.exec(given ?? '')
  if (!numbers)
    throw new Error(
      `${file}: no version. Give the config one (version: '1.0.0'), or the package.json beside it`
    )
  const [major, minor, patch] = numbers.slice(1).map(Number)

  const web = resolve(dir, config.web ?? 'dist')
  if (!existsSync(join(web, 'index.html')))
    throw new Error(
      `${web} has no index.html: build the web app first, or point \`web\` in the config at its folder`
    )
  const out = join(dir, 'native')
  if (!relative(web, out).startsWith('..'))
    throw new Error(
      `the web build (${web}) would contain the native builds (${out}): point \`web\` at a folder holding only the web build`
    )

  const named =
    typeof config.icon === 'string' ? { square: config.icon } : config.icon
  const icon = named
    ? {
        square: resolve(dir, named.square),
        layered: named.layered ? resolve(dir, named.layered) : undefined,
        background: named.background ?? '#ffffff',
      }
    : {
        square: join(PKG, 'shells/icon/app-icon.svg'),
        layered: join(PKG, 'shells/icon/AppIcon.icon'),
        background: '#ffffff',
      }
  for (const path of [icon.square, icon.layered])
    if (path && !existsSync(path))
      throw new Error(`${file}: no icon at ${path}`)
  const launched = launchScreen(config)
  const launch = {
    ...launched,
    image: launched.image ? resolve(dir, launched.image) : null,
  }
  if (launch.image && !existsSync(launch.image))
    throw new Error(`${file}: no launch image at ${launch.image}`)

  return {
    dir,
    config,
    shell: shellConfig(config),
    id: config.appId,
    androidId: config.appId.replaceAll('-', '_'),
    name: config.name,
    shortName: config.shortName ?? config.name,
    version: `${major}.${minor}.${patch}`,
    // What Tauri derives from a version, so an update never goes down.
    build: major * 1_000_000 + minor * 1000 + patch,
    web,
    icon,
    placeholderIcon: !named,
    orientation: orientationOf(config.orientation),
    languages: config.languages ?? [],
    reasons: permissionReasons(config),
    usesNonExemptEncryption: config.usesNonExemptEncryption ?? null,
    launch,
    work: join(out, 'work'),
    out,
  }
}

// The build number of an upload to App Store Connect: the moment of the build, in UTC, as
// two numbers (yymmdd.hhmmss, without leading zeros: 261205.95300 is 09:53:00). App Store
// Connect refuses a build number it has had, and `build` changes only with the version, so a
// second upload of one version would be refused; the time is new on every build and only
// goes up, whatever the version.
export function storeBuildNumber(at = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0')
  const day = `${two(at.getUTCFullYear() % 100)}${two(
    at.getUTCMonth() + 1
  )}${two(at.getUTCDate())}`
  const time =
    at.getUTCHours() * 10000 + at.getUTCMinutes() * 100 + at.getUTCSeconds()
  return `${Number(day)}.${time}`
}

/*
  A store build's version code on Android: the version's own number (1.0.0 is 1000000, what
  0.5.0 used for every store build) plus the minutes since 2024 began, in UTC. Google Play
  refuses a bundle whose versionCode it has had before, or one lower than it has had: the
  version's number alone is the same for every build of a version, and the minutes alone
  (about 1.5 million now) are lower than an app at 2.0.0 or later already sent with 0.5.0
  (the 0.6.0 review). The sum only goes up, build to build and version to version, and stays
  under Play's 2,100,000,000 for some thousands of years. Two store builds in one minute would
  share one: Play refuses the second.
*/
export function storeVersionCode(at = new Date(), version = 0): number {
  return version + Math.floor((at.getTime() - Date.UTC(2024, 0, 1)) / 60_000)
}

// A copy of a folder. On a Mac it is a clone (no bytes are copied until one side changes),
// so a large web build costs nothing to stage.
export async function copyFolder(from: string, to: string) {
  await rm(to, { recursive: true, force: true })
  await mkdir(dirname(to), { recursive: true })
  if (process.platform === 'darwin') run(['cp', '-Rc', from, to])
  else await cp(from, to, { recursive: true })
}

// The web build as a shell is given it: the app's own files and the shell's copy of the
// config, in native/work/web. The app's web build itself is never written to.
export async function stage(app: App): Promise<string> {
  await mkdir(app.out, { recursive: true })
  // Builds are products, not source: the folder ignores itself.
  await writeFile(join(app.out, '.gitignore'), '*\n')
  const web = join(app.work, 'web')
  await copyFolder(app.web, web)
  await writeFile(
    join(web, SHELL_CONFIG),
    JSON.stringify(app.shell, null, 2) + '\n'
  )
  return web
}

export const declares = (app: App, capability: string) =>
  app.shell.capabilities[capability] != null

// The app's files are the player's, in a folder they can find (files: true), not the app's own
// data, never shown (files: 'private').
export const filesShown = (app: App) => app.shell.capabilities.files === true

// Text as it is written inside an XML element or attribute.
export const xml = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

// A name as a file name: what a name may hold that a path may not is dropped.
export const fileName = (name: string) =>
  name.replace(/[/\\:*?"<>|\0]/g, '').trim() || 'app'
