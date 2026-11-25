# Sourced by every test command: the one emulator, the one package.
S=/private/tmp/claude-501/-Users-tonioloewald-tosijs-native/724ae0d0-bca7-4c3e-9168-e677864a1f5b/scratchpad/spike-background-android
ADB="$HOME/Library/Android/sdk/platform-tools/adb"
A() { "$ADB" -s emulator-5556 "$@"; }
PKG=net.tosijs.spike.background
ACT=$PKG/.MainActivity
# start <opts> <page query> [job page query]: a fresh process, with a clean log.
start() {
  A shell am force-stop $PKG
  A logcat -c
  A shell "am start -W -n $ACT --es opts '$1' --es q '$2' --es jobq '$3'" | grep -E 'Status|TotalTime|Error'
}
# the spike's own log lines, with logcat's wall-clock time in front
L() { A logcat -d -v time -s spike-bg:I | sed -E 's/^[0-9-]+ //; s/ I\/spike-bg\( *[0-9]+\)://'; }
