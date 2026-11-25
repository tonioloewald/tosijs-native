# Shared by the run scripts: source it. Everything goes to the spike's own simulator.
UDID=6149C0F5-600A-46FD-A560-A3DF90A0E9A9
ID=net.tosijs.spike.background
PORT=8747
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ms() { perl -MTime::HiRes=time -e 'printf "%d\n", time*1000'; }
container() { xcrun simctl get_app_container "$UDID" "$ID" data; }
# config RUN key=value ...   writes Documents/config.json (what a system launch reads)
config() {
  RUN=$1; shift
  C=$(container)
  mkdir -p "$C/Documents"
  { printf '{"run":"%s","server":"http://127.0.0.1:%s"' "$RUN" "$PORT"
    for kv in "$@"; do printf ',"%s":"%s"' "${kv%%=*}" "${kv#*=}"; done
    printf '}\n'; } > "$C/Documents/config.json"
  rm -f "$C/Documents/$RUN.log"
  HOST="$ROOT/logs/ios-$RUN.host"; : > "$HOST"
}
note() { echo "$(ms) $*" >> "$HOST"; }
cmd() { note "cmd $1"; xcrun simctl spawn "$UDID" notifyutil -p "$ID.cmd.$1"; }
launch() { note "launch"; xcrun simctl launch --terminate-running-process "$UDID" "$ID" >/dev/null; }
bg() { note "background"; xcrun simctl launch "$UDID" com.apple.Preferences >/dev/null; }
fg() { note "foreground"; xcrun simctl launch "$UDID" "$ID" >/dev/null; }
terminate() { note "terminate"; xcrun simctl terminate "$UDID" "$ID" 2>/dev/null || true; }
pull() { cp "$(container)/Documents/$RUN.log" "$ROOT/logs/ios-$RUN.log"; echo "logs/ios-$RUN.log: $(wc -l < "$ROOT/logs/ios-$RUN.log") lines"; }
apppid() { xcrun simctl spawn "$UDID" launchctl list 2>/dev/null | awk -v id="$ID" '$3 ~ id {print $1}' | head -1; }
