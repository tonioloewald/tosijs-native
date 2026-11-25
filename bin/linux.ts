/*
  Linux builds on this Mac, in a long-lived Debian trixie container (Apple's `container`;
  Raspberry Pi OS is built on trixie). arm64 runs at native speed, which is the Pi's
  architecture. The repo is mounted at /src; Cargo builds into /root/target so the Mac's
  shells/tauri/target is never touched.

    bun run linux contract   # the contract suite in the Tauri shell, in WebKitGTK under Xvfb
    bun run linux deb        # a release .deb, copied to shells/linux/out/

  The first run creates the container and installs the toolchain (shells/linux/setup.sh,
  a few minutes). Needs `container system start` once per boot.
*/
const NAME = 'tosijs-linux'
const ENV =
  '. $HOME/.cargo/env && export PATH=$HOME/.bun/bin:$PATH CARGO_TARGET_DIR=/root/target && cd /src'
const TASKS: Record<string, string> = {
  // A sound server with nowhere to play, so the page's audio is tested as on a desktop (a
  // container has no sound device, and WebKitGTK cannot load a sound without an output).
  contract:
    '(pulseaudio --check || pulseaudio -D --exit-idle-time=-1 2>/dev/null || true) && xvfb-run -a dbus-run-session bun run contract:tauri',
  // bin/tauri-config.ts builds and stages the hello app, and prints what Tauri is compiled with.
  deb: `export TAURI_CONFIG="$(bun bin/tauri-config.ts)" && (cd shells/tauri && cargo tauri build --bundles deb) && mkdir -p shells/linux/out && cp /root/target/release/bundle/deb/*.deb shells/linux/out/`,
}

const task = process.argv[2]
if (!task || !TASKS[task]) {
  console.error(`usage: bun run linux <${Object.keys(TASKS).join('|')}>`)
  process.exit(2)
}

const run = (cmd: string[]) =>
  Bun.spawnSync(cmd, { stdout: 'inherit', stderr: 'inherit' }).exitCode ?? 1
const quiet = (cmd: string[]) =>
  Bun.spawnSync(cmd, { stdout: 'pipe', stderr: 'pipe' })

const state = quiet(['container', 'inspect', NAME])
if (state.exitCode !== 0 || state.stdout.toString().trim() === '[]') {
  const created = run([
    'container',
    'run',
    '-d',
    '--name',
    NAME,
    '--arch',
    'arm64',
    '--cpus',
    '8',
    '--memory',
    '8g',
    '-v',
    `${process.cwd()}:/src`,
    'debian:trixie',
    'sleep',
    'infinity',
  ])
  if (created !== 0) process.exit(created)
  const setup = run([
    'container',
    'exec',
    NAME,
    'sh',
    '/src/shells/linux/setup.sh',
  ])
  if (setup !== 0) process.exit(setup)
} else if (!state.stdout.toString().includes('"running"')) {
  run(['container', 'start', NAME])
}

process.exit(
  run(['container', 'exec', NAME, 'bash', '-lc', `${ENV} && ${TASKS[task]}`])
)
