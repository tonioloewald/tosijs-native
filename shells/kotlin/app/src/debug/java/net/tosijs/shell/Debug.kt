// The `debug.*` methods: what the contract suite's harness needs (shells/hello/hello.ts).
// This file is the debug build's only; src/release has a Debug with none of it, so a
// release APK contains no debug method at all.

package net.tosijs.shell

import android.app.Activity
import android.app.UiModeManager
import android.content.Context
import android.media.AudioManager
import android.os.Build
import android.util.Log
import java.io.File
import org.json.JSONArray
import org.json.JSONObject

object Debug {
    // Lets Chrome's inspector attach to the page.
    const val INSPECTABLE = true

    // True when nobody is there to answer a sheet: a contract run, which is a `contract`
    // marker file in the data directory (an Android app inherits no environment;
    // bin/android-kotlin.ts writes it with `adb shell run-as`).
    fun unattended(context: Context) = File(context.dataDir, "contract").exists()

    /** Answers a `debug.*` method. False when `method` is not one. */
    fun call(shell: Shell, method: String, args: JSONObject, answer: (JSONObject) -> Unit): Boolean {
        fun arg(name: String): String =
            args.opt(name) as? String ?: throw BridgeError("missing string argument \"$name\"")
        val dataDir = shell.context.dataDir
        when (method) {
            "debug.mode" -> {
                // `try` names a button of the hello page to press at launch, so a capability
                // can be watched working without anyone tapping.
                val button = File(dataDir, "try").takeIf { it.isFile }?.readText()?.trim()
                // Which launch of a contract run this is: what the marker file says.
                val session = File(dataDir, "contract").takeIf { it.isFile }?.readText()?.trim()?.ifEmpty { null }
                answer(
                    JSONObject().put("contract", unattended(shell.context)).put("try", button ?: JSONObject.NULL)
                        .put("session", session ?: JSONObject.NULL),
                )
            }
            "debug.reset" -> {
                shell.saves = JSONObject()
                // Nothing owned to reset: ownership is the store's alone (Billing).
                shell.achievements = JSONArray()
                shell.tasks = JSONObject()
                shell.abandonRun()
                Media.stop(shell.context)
                Playback.unload()
                Downloads.removeContractFiles(shell.context)
                Location.reset(shell.context)
                TaskJob.cancel(shell.context)
                shell.persist()
                // Only the suite's own files: never one the player made.
                shell.listing().filter { it.name.startsWith("contract-") }.forEach { it.delete() }
                shell.ownChange()
                Notices.removeContractNotices(shell.context)
                val next = args.optJSONObject("capabilities") ?: shell.bundled
                shell.resetSettings(next)
                shell.capabilities = next
                shell.settingsReset()
                shell.launchLink = null
                shell.platform.keepAwake(false)
                answer(JSONObject())
            }
            "debug.external" -> {
                // A save arrives as a cloud store would deliver it from another device.
                val key = arg("key")
                val value = args.opt("value") as? String
                if (value == null) shell.saves.remove(key) else shell.saves.put(key, value)
                shell.persist()
                shell.emit("store.changed", JSONObject().put("keys", JSONArray(listOf(key))))
                answer(JSONObject())
            }
            "debug.file" -> {
                // A file arrives in the folder from outside the app: written without telling
                // the shell it was its own change, so the folder no longer matches its picture.
                val name = plainName(args.opt("name")) ?: throw BridgeError("debug.file: that is not a plain file name")
                val bytes = base64(args.opt("base64")) ?: throw BridgeError("debug.file: not base64")
                shell.writeFile(File(shell.folder, name), bytes)
                shell.noticeFiles()
                answer(JSONObject())
            }
            "debug.location" -> {
                // The device reports positions, as the system's location service would.
                val list = args.optJSONArray("fixes") ?: throw BridgeError("debug.location: fixes")
                Location.keep(shell.context, (0 until list.length()).mapNotNull { list.optJSONObject(it) })
                answer(JSONObject())
            }
            "debug.media" -> {
                // The player presses one of the system's media buttons: what the system's own
                // would do (Media.press), play and pause acting on the shell's player too.
                Media.press(arg("command"), (args.opt("position") as? Number)?.toDouble(), shell.emit)
                answer(JSONObject())
            }
            "debug.interrupt" -> {
                // Another app takes the audio for a while (began), or gives it back (ended), as Android
                // tells the shell's player.
                Playback.focusChanged(
                    if (arg("phase") == "ended") AudioManager.AUDIOFOCUS_GAIN else AudioManager.AUDIOFOCUS_LOSS_TRANSIENT,
                )
                answer(JSONObject())
            }
            "debug.route" -> {
                // The headphones go: only the system may send the notice itself (bin/crash-android.ts has
                // it sent).
                Playback.headphonesGone()
                answer(JSONObject())
            }
            "debug.mediaReset" -> {
                // The system's media server has died, and every player with it.
                Playback.remake()
                answer(JSONObject())
            }
            "debug.store.slow" -> {
                // Google Play takes this long to answer the next question.
                shell.billing.slow((args.opt("seconds") as? Number)?.toDouble() ?: throw BridgeError("debug.store.slow: seconds"))
                answer(JSONObject())
            }
            "debug.task" -> {
                // The system wakes the app for a background run, as TaskJob does.
                val deadline = (args.opt("deadline") as? Number)?.toLong() ?: throw BridgeError("debug.task: deadline")
                shell.wake(deadline) { }
                answer(JSONObject())
            }
            "debug.setting" -> {
                // The player changes a setting as a system page would store it: no check.
                shell.storeSetting(arg("key"), args.opt("value"))
                answer(JSONObject())
            }
            "debug.download" -> {
                // A download kept as if fetched (plain: over plain HTTP, with cleartextMedia), for
                // the suite to see how it is served without going out to the internet.
                val name = arg("name")
                val bytes = base64(args.opt("base64")) ?: throw BridgeError("debug.download: not base64")
                val file = Downloads.file(shell.context, name) ?: throw BridgeError("debug.download: not a plain name")
                file.writeBytes(bytes)
                File(Downloads.folder(shell.context), name + Downloads.SIDECAR).writeText(
                    JSONObject().put("type", args.optString("type", "")).put("total", bytes.size).put("ranged", false)
                        .put("url", "debug").put("plain", args.optBoolean("plain", false)).toString(),
                )
                answer(JSONObject())
            }
            "debug.textScale" -> {
                // The player sets the system's text size to this factor (null: back to theirs).
                val scale = (args.opt("scale") as? Number)?.toDouble()
                if (scale != null && (scale < 0.5 || scale > 4)) throw BridgeError("debug.textScale: scale, from 0.5 to 4, or null")
                shell.setTextScale(scale)
                answer(JSONObject())
            }
            "debug.showSettings" -> {
                // The system asks the app to show its settings (the gear on App info).
                shell.emit("settings.show", JSONObject())
                answer(JSONObject())
            }
            "debug.appearance" -> {
                // The app's own light or dark mode, as the player's phone switching at sunset
                // would set it with the app open (dark: true or false; null follows the system
                // again), and whether the system bars' icons are dark now.
                if (args.has("dark")) {
                    if (Build.VERSION.SDK_INT < 31) throw BridgeError("debug.appearance: Android 12 or later")
                    val modes = shell.context.getSystemService(UiModeManager::class.java)
                    modes.setApplicationNightMode(
                        when (args.opt("dark")) {
                            true -> UiModeManager.MODE_NIGHT_YES
                            false -> UiModeManager.MODE_NIGHT_NO
                            else -> UiModeManager.MODE_NIGHT_AUTO
                        },
                    )
                }
                answer(JSONObject().put("darkIcons", shell.platform.darkBarIcons() ?: JSONObject.NULL))
            }
            "debug.back" -> {
                // The player presses Back (or makes the back gesture).
                answer(JSONObject().put("handled", shell.platform.back()))
            }
            "debug.notification" -> {
                // The player opens the app through this notification.
                Notices.wasOpened(arg("id"))
                answer(JSONObject())
            }
            "debug.emit" -> {
                // Sends an event to the page the way the shell's own lifecycle does.
                shell.emit(arg("event"), args.optJSONObject("payload") ?: JSONObject())
                answer(JSONObject())
            }
            "debug.appLink" -> {
                // The system hands the shell a link to the app's site, as an App Link intent
                // would reach MainActivity: `launch` for the one that launched the app.
                answer(JSONObject().put("taken", shell.appLink(arg("url"), launching = args.optBoolean("launch"))))
            }
            "debug.cue" -> {
                // A page staging something for a script outside (an app's own check): one line,
                // to logcat, as the Swift shell's goes to stdout, for the script to read.
                val cue = arg("cue")
                if (cue.isEmpty() || cue.contains('\n')) throw BridgeError("debug.cue: one line of text")
                Log.i("tosijs-native", "TOSIJS_NATIVE_CUE $cue")
                answer(JSONObject())
            }
            "debug.report" -> {
                // An Android app has no stdout: the report goes to logcat. One entry holds
                // about 4000 bytes, so a longer report is sent in numbered parts, which
                // bin/android-kotlin.ts joins. ASCII only, so no part can split a character.
                val json = (args.opt("report") ?: JSONObject.NULL).toString()
                    .replace(Regex("[^\\x20-\\x7e]")) { "\\u%04x".format(it.value[0].code) }
                if (json.length <= 3500) {
                    Log.i("tosijs-native", "TOSIJS_NATIVE_CONTRACT_REPORT $json")
                } else {
                    val parts = json.chunked(3500)
                    parts.forEachIndexed { i, part ->
                        Log.i("tosijs-native", "TOSIJS_NATIVE_CONTRACT_REPORT_PART ${i + 1}/${parts.size} $part")
                    }
                }
                answer(JSONObject())
                (shell.context as? Activity)?.finishAndRemoveTask()
            }
            else -> return false
        }
        return true
    }
}
