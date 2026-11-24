// Read-only: is the display asleep or the session locked? (Explains occlusion results.)
import CoreGraphics
import Foundation
let id = CGMainDisplayID()
print("displayAsleep:", CGDisplayIsAsleep(id) != 0, "active:", CGDisplayIsActive(id) != 0, "online:", CGDisplayIsOnline(id) != 0)
if let d = CGSessionCopyCurrentDictionary() as? [String: Any] {
    print("screenLocked:", d["CGSSessionScreenIsLocked"] ?? "absent", "onConsole:", d["kCGSSessionOnConsoleKey"] ?? "absent")
}
