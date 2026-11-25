#!/bin/sh
# Sets up a Debian trixie machine (Raspberry Pi OS is built on trixie) to build the Tauri
# shell and run its contract: WebKitGTK, Rust, the Tauri CLI, Bun, Xvfb for a display, and
# PulseAudio for somewhere to send sound (with no device, a null sink).
# Used by bin/linux.ts in a long-lived container, and works the same on a real Pi.
set -e
SUDO=$([ "$(id -u)" = 0 ] && echo "" || echo sudo)
$SUDO apt-get update
$SUDO apt-get install -y --no-install-recommends \
  build-essential curl wget file unzip ca-certificates pkg-config git \
  libwebkit2gtk-4.1-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev \
  xvfb xauth dbus-x11 pulseaudio
command -v cargo >/dev/null || curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain 1.93.0
. "$HOME/.cargo/env"
command -v cargo-tauri >/dev/null || cargo install tauri-cli --version '^2' --locked
command -v bun >/dev/null || curl -fsSL https://bun.sh/install | bash -s bun-v1.4.2
