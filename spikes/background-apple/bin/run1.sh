#!/bin/sh
# First look: launch, run the page task in the foreground, background (submits the task
# requests), then ask the app to simulate a refresh launch while it is in the background.
. "$(dirname "$0")/lib.sh"
config "${1:-first}" taskMode=hold
launch; sleep 5
cmd task; sleep 4
bg; sleep 6
cmd simulate-refresh; sleep 8
cmd dump; sleep 1
fg; sleep 4
pull
terminate
