#!/bin/sh
# First macOS series: every state for 30 s, without and with ProcessInfo.beginActivity.
# (Run while the display was asleep, so the page was hidden throughout.)
cd "$(dirname "$0")/.."
bin/mac-run.sh asleep-none -phase 30
bin/mac-run.sh asleep-activity -phase 30 -activity userInitiated
