#!/bin/sh
# owner-sync-test.sh <UDID-A> <UDID-B> [TEAMID]
# Proves real iCloud key-value sync between two Simulators that the owner has signed in to
# the same Apple account (Settings > Apple Account, in each). Not run by the spike: signing
# in needs the owner. TEAMID is the 10-character team prefix (default: the spike's made-up one).
set -e
cd "$(dirname "$0")"
A=$1; B=$2; TEAM=${3:-SPIKETEAM0}
[ -n "$B" ] || { echo "usage: $0 <UDID-A> <UDID-B> [TEAMID]"; exit 2; }
sed -i '' "s/[A-Z0-9]\{10\}\.net\.tosijs\.spike\.icloud/$TEAM.net.tosijs.spike.icloud/g" kvs.entitlements
./build-ios.sh section sync
for D in $A $B; do xcrun simctl install $D build/ios-section/Probe.app; done
echo "== B listens (3 minutes)"
xcrun simctl launch --console-pty --terminate-running-process $B net.tosijs.spike.icloud listen 2>&1 | grep -a PROBE &
sleep 5
echo "== A writes"
xcrun simctl launch --console-pty --terminate-running-process $A net.tosijs.spike.icloud write "hello-from-A-$(date +%H%M%S)" 2>&1 | grep -a "set probe.key\|ubiquityIdentityToken\|synchronize() after"
for i in 1 2 3 4 5 6; do xcrun simctl icloud_sync $A; sleep 5; xcrun simctl icloud_sync $B; sleep 5; done
echo "== PASS if B printed: notification didChangeExternally reason=serverChange keys=[\"probe.key\"] and the value A wrote"
echo "== and both printed ubiquityIdentityToken=non-nil (the token works with only the key-value entitlement)"
wait
