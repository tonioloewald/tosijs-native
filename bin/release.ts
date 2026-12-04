/*
  Builds the hello-world demo binaries for a release into release/<version>/, runs the
  contract in every shell first (a shell that fails is not shipped), and writes
  DOWNLOADS.md (a doc-site page linking them at their CDN addresses) from the manifest.

    bun run release             # Developer ID signed + notarised Mac builds
    bun run release --unsigned  # a dry run: ad hoc Mac builds, NOT for publishing, into
                                #   release/<version>-unsigned/

  The version is package.json's; it is synced into tauri.conf.json. Mac builds ship as a
  zip of the notarised, stapled .app (a stapled app inside a zip passes Gatekeeper; a DMG
  would need notarising separately, see deployment.md "Tauri desktop apps").

  Signing reads the same environment Tauri does: APPLE_API_KEY, APPLE_API_ISSUER,
  APPLE_API_KEY_PATH (notarytool), and the "Developer ID Application" identity in the
  keychain (or APPLE_SIGNING_IDENTITY). Publishing (to cdn.tosijs.net) is a separate,
  deliberate step; this only builds.
*/
import { createHash } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { verifyAppIcon } from './icons'
import { macEntitlements } from './mac'

const unsigned = process.argv.includes('--unsigned')
const { version } = JSON.parse(await readFile('package.json', 'utf8'))
// A dry run has its own folder: it must never replace the signed builds of a version.
const OUT = resolve(`release/${version}${unsigned ? '-unsigned' : ''}`)
export const CDN = `https://cdn.tosijs.net/tosijs-native/hello/${version}`

const run = (cmd: string[], cwd = '.', env: Record<string, string> = {}) => {
  const r = Bun.spawnSync(cmd, {
    cwd,
    env: { ...process.env, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (r.exitCode !== 0) {
    throw new Error(`${cmd.join(' ')}\n${r.stdout}${r.stderr}`)
  }
  return r.stdout.toString()
}

// Runs a `bun run contract:*` (or `linux contract`) script and returns its summary line;
// a shell whose contract fails stops the release.
const contract = (script: string[]) => {
  const r = Bun.spawnSync(['bun', 'run', ...script], {
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const summary = r.stdout.toString().trim().split('\n').at(-1) ?? ''
  if (r.exitCode !== 0)
    throw new Error(
      `contract failed: ${script.join(' ')}\n${r.stdout}${r.stderr}`
    )
  return summary.replace(/^\w+: /, '')
}

const identity = () =>
  process.env.APPLE_SIGNING_IDENTITY ??
  run(['security', 'find-identity', '-v', '-p', 'codesigning'])
    .split('\n')
    .map((l) => l.match(/"(Developer ID Application: [^"]+)"/)?.[1])
    .find(Boolean) ??
  (() => {
    throw new Error('no "Developer ID Application" identity in the keychain')
  })()

// Signs (hardened runtime), notarises and staples an .app, for the shells Tauri doesn't
// sign itself. Under a hardened runtime a device permission the config declares also needs
// its entitlement: the ones bin/mac.ts wrote beside the app.
const notarise = (app: string) => {
  run([
    'codesign',
    '--force',
    '--options',
    'runtime',
    '--timestamp',
    '--entitlements',
    macEntitlements(app),
    '--sign',
    identity(),
    app,
  ])
  const zip = join(mkdtempSync(join(tmpdir(), 'notarise-')), 'app.zip')
  run(['ditto', '-c', '-k', '--keepParent', app, zip])
  const {
    APPLE_API_KEY_PATH: key,
    APPLE_API_KEY: keyId,
    APPLE_API_ISSUER: issuer,
  } = process.env
  if (!key || !keyId || !issuer) {
    throw new Error(
      'notarising needs APPLE_API_KEY_PATH, APPLE_API_KEY and APPLE_API_ISSUER'
    )
  }
  run([
    'xcrun',
    'notarytool',
    'submit',
    zip,
    '--key',
    key,
    '--key-id',
    keyId,
    '--issuer',
    issuer,
    '--wait',
  ])
  run(['xcrun', 'stapler', 'staple', app])
}

const zipApp = (app: string, name: string) => {
  const zip = join(OUT, name)
  run(['ditto', '-c', '-k', '--keepParent', app, zip])
  return zip
}

// "macOS 10.13+ (Apple silicon)", read from the built app rather than assumed.
const macPlatform = (app: string) => {
  const min = run([
    'plutil',
    '-extract',
    'LSMinimumSystemVersion',
    'raw',
    `${app}/Contents/Info.plist`,
  ]).trim()
  return `macOS ${min.replace(/\.0$/, '')}+ (Apple silicon)`
}

type Build = {
  file: string
  platform: string
  shell: string
  contract: string
  signed: string
}
const builds: Build[] = []

await rm(OUT, { recursive: true, force: true })
await mkdir(OUT, { recursive: true })

// Keep tauri.conf.json's version in step with package.json (lukko's convention).
const tauriConf = 'shells/tauri/tauri.conf.json'
const conf = JSON.parse(await readFile(tauriConf, 'utf8'))
if (conf.version !== version) {
  conf.version = version
  await writeFile(tauriConf, JSON.stringify(conf, null, 2) + '\n')
}

console.log('contracts…')
const tauriResult = contract(['contract:tauri'])
const swiftResult = contract(['contract:swift'])
const linuxResult = contract(['linux', 'contract'])

console.log('macOS, Tauri…')
run(
  [
    '../../node_modules/.bin/tauri',
    'build',
    '--bundles',
    'app',
    ...(unsigned ? ['--no-sign'] : []),
  ],
  'shells/tauri',
  // The policy the shell's pages are served with, from the hello app's config.
  { TAURI_CONFIG: run(['bun', 'bin/tauri-config.ts']).trim() }
)
const tauriApp =
  'shells/tauri/target/release/bundle/macos/tosijs-native hello.app'
verifyAppIcon(tauriApp)
builds.push({
  file: basename(
    zipApp(tauriApp, `tosijs-native-hello-${version}-macos-tauri.zip`)
  ),
  platform: macPlatform(tauriApp),
  shell: 'Tauri',
  contract: tauriResult,
  signed: unsigned ? 'unsigned (dry run)' : 'Developer ID, notarised',
})

console.log('macOS, Swift…')
run(['bun', 'bin/hello-run.ts', 'mac'])
const swiftApp = 'shells/hello/native/mac/tosijs-native hello.app'
if (!unsigned) notarise(swiftApp)
builds.push({
  file: basename(
    zipApp(swiftApp, `tosijs-native-hello-${version}-macos-swift.zip`)
  ),
  platform: macPlatform(swiftApp),
  shell: 'Swift',
  contract: swiftResult,
  signed: unsigned ? 'unsigned (dry run)' : 'Developer ID, notarised',
})

console.log('Linux arm64…')
run(['bun', 'bin/linux.ts', 'deb'])
const deb = `shells/linux/out/tosijs-native hello_${version}_arm64.deb`
const debName = `tosijs-native-hello-${version}-linux-arm64.deb`
await cp(deb, join(OUT, debName))
builds.push({
  file: debName,
  platform: 'Linux arm64, Debian 13 family (Raspberry Pi OS)',
  shell: 'Tauri',
  contract: linuxResult,
  signed: 'n/a',
})

const manifest = await Promise.all(
  builds.map(async (b) => {
    const data = await readFile(join(OUT, b.file))
    return {
      ...b,
      url: `${CDN}/${b.file}`,
      bytes: (await stat(join(OUT, b.file))).size,
      sha256: createHash('sha256').update(data).digest('hex'),
    }
  })
)
await writeFile(
  join(OUT, 'manifest.json'),
  JSON.stringify({ version, builds: manifest }, null, 2) + '\n'
)

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`
await writeFile(
  // A dry run's page stays with its builds, so the site never links unsigned ones.
  unsigned ? join(OUT, 'DOWNLOADS.md') : 'DOWNLOADS.md',
  // The first line places the page in the site's nav, as each doc page's own first line does.
  `<!--{ "pin": "top", "order": 5, "description": "Hello-world demo builds of tosijs-native, one per native shell, each running the contract suite in its own web view." }-->

# Downloads

Hello-world demo builds of tosijs-native ${version}: the same page in each native shell,
running the contract suite inside its own web view and showing the result. Generated by
\`bun run release\` from \`release/${version}/manifest.json\`; don't edit by hand.

| Download | Runs on | Shell | Contract in that shell | Signing | Size |
| --- | --- | --- | --- | --- | --- |
${manifest
  .map(
    (b) =>
      `| [${b.file}](${b.url}) | ${b.platform} | ${b.shell} | ${b.contract} | ${
        b.signed
      } | ${mb(b.bytes)} |`
  )
  .join('\n')}

Skipped contract cases need a store (purchases) or a simulated pause, which these builds
don't have; skipped is never counted as passed.

- **macOS:** unzip and open. The notarised apps open without a Gatekeeper warning.
- **Raspberry Pi OS / Debian:** \`sudo apt install ./${debName}\`, then find
  *tosijs-native hello* in the app menu.

SHA-256:

${manifest.map((b) => `- \`${b.file}\`: \`${b.sha256}\``).join('\n')}
`
)
console.log(
  `release ${version}${unsigned ? ' (unsigned dry run)' : ''}: ${OUT}`
)
for (const b of manifest)
  console.log(`  ${b.file}  ${mb(b.bytes)}  ${b.contract}`)
