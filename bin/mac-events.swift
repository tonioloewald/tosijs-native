// mac-events.swift <pid> windows | click | key <code> [cmd] [shift] | type <text>
import AppKit
import CoreGraphics

let args = CommandLine.arguments
guard args.count >= 3, let pid = pid_t(args[1]) else { print("usage"); exit(2) }
let windows = (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? [])
    .filter { ($0[kCGWindowOwnerPID as String] as? pid_t) == pid && ($0[kCGWindowLayer as String] as? Int) == 0 }
func bounds(_ w: [String: Any]) -> CGRect {
    CGRect(dictionaryRepresentation: w[kCGWindowBounds as String] as! CFDictionary)!
}
let source = CGEventSource(stateID: .hidSystemState)
switch args[2] {
case "windows":
    for w in windows { print(bounds(w)) }
case "click":
    guard let w = windows.first else { print("no window"); exit(1) }
    NSRunningApplication(processIdentifier: pid)?.activate()
    usleep(300_000)
    let b = bounds(w)
    let at = CGPoint(x: b.midX, y: b.midY)
    CGEvent(mouseEventSource: source, mouseType: .leftMouseDown, mouseCursorPosition: at, mouseButton: .left)!.post(tap: .cghidEventTap)
    usleep(50_000)
    CGEvent(mouseEventSource: source, mouseType: .leftMouseUp, mouseCursorPosition: at, mouseButton: .left)!.post(tap: .cghidEventTap)
case "key":
    let code = CGKeyCode(args[3])!
    var flags: CGEventFlags = []
    if args.contains("cmd") { flags.insert(.maskCommand) }
    if args.contains("shift") { flags.insert(.maskShift) }
    for down in [true, false] {
        let e = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)!
        e.flags = flags
        e.post(tap: .cghidEventTap)
        usleep(30_000)
    }
case "type":
    for ch in args[3].utf16 {
        for down in [true, false] {
            let e = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down)!
            var c = ch
            e.keyboardSetUnicodeString(stringLength: 1, unicodeString: &c)
            e.post(tap: .cghidEventTap)
            usleep(10_000)
        }
    }
default:
    exit(2)
}
