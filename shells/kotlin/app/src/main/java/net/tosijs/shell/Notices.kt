// Local notifications, for `notifications.*` in src/bridge.tjs: the Android half of what
// shells/swift/Sources/TosijsNativeCore/Notices.swift does with UserNotifications.
//
// Android keeps no list of what an app has scheduled, forgets every alarm at a reboot, and
// tells an app nothing about which notification started it. So the schedule is a file beside
// the save file (never inside it: it is not a save, and is not backed up), the alarms are
// armed again when the device boots, and the notification's own intent carries its id.
//
// Inexact on purpose (`setAndAllowWhileIdle`): an exact alarm needs a permission Play gives
// only to clocks and calendars. A notification may be minutes late on a sleeping device.
//
// A tap can start the app, long before any page exists, so taps wait in `opened` until the
// page asks (`notifications.opened`).

package net.tosijs.shell

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import java.io.File
import java.io.IOException
import org.json.JSONObject

object Notices {
    const val OPENED = "net.tosijs.shell.OPENED"
    internal const val FIRE = "net.tosijs.shell.NOTICE"
    private const val SCHEME = "tosijs-notice"
    private const val CHANNEL = "notices"
    private const val IMMUTABLE = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

    // The notifications the player opened the app through that the page has not been told
    // about, oldest first.
    private val opened = mutableListOf<String>()

    // Set by the activity while there is a page to tell.
    var emit: ((String, JSONObject) -> Unit)? = null

    // --- the schedule: { id: { title, body, at } } ----------------------------------------

    private fun file(context: Context) = File(context.dataDir, "tosijs-native.notices.json")

    private fun read(context: Context): JSONObject = try {
        JSONObject(file(context).readText())
    } catch (e: Exception) {
        JSONObject()
    }

    private fun write(context: Context, schedule: JSONObject) {
        val file = file(context)
        val tmp = File(file.path + ".tmp")
        try {
            tmp.writeText(schedule.toString())
            if (!tmp.renameTo(file)) throw IOException("rename failed")
        } catch (e: IOException) {
            throw BridgeError("could not write the notification schedule: ${e.message}")
        }
    }

    // One PendingIntent per id: the id is the intent's data, which is part of its identity.
    private fun alarm(context: Context, id: String) = PendingIntent.getBroadcast(
        context, 0,
        Intent(context, NoticeReceiver::class.java).setAction(FIRE).setData(Uri.fromParts(SCHEME, id, null)),
        IMMUTABLE,
    )

    private fun arm(context: Context, id: String, at: Long) {
        context.getSystemService(AlarmManager::class.java)
            .setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm(context, id))
    }

    /** Schedules, or replaces, the notification with this id. */
    fun schedule(context: Context, id: String, title: String, body: String, at: Long) {
        write(context, read(context).put(id, JSONObject().put("title", title).put("body", body).put("at", at)))
        arm(context, id, at)
    }

    /** Cancels a notification that has not been shown yet. One that is not there is fine. */
    fun cancel(context: Context, id: String) {
        context.getSystemService(AlarmManager::class.java).cancel(alarm(context, id))
        val schedule = read(context)
        if (schedule.remove(id) != null) write(context, schedule)
    }

    /** The ids still to come, sorted. */
    fun pending(context: Context): List<String> = read(context).keys().asSequence().sorted().toList()

    /** Arms every alarm again: after a reboot, which forgets them all, and at each launch. */
    fun rearm(context: Context) {
        val schedule = read(context)
        for (id in schedule.keys()) {
            schedule.optJSONObject(id)?.let { arm(context, id, it.optLong("at")) }
        }
    }

    // Its time has come: show it, and it is no longer pending.
    internal fun fire(context: Context, id: String) {
        val schedule = read(context)
        val notice = schedule.optJSONObject(id) ?: return
        schedule.remove(id)
        write(context, schedule)
        val manager = context.getSystemService(NotificationManager::class.java)
        val builder = if (Build.VERSION.SDK_INT >= 26) {
            // One channel, named after the app: the player sees it in the system's settings.
            val name = context.applicationInfo.loadLabel(context.packageManager)
            manager.createNotificationChannel(NotificationChannel(CHANNEL, name, NotificationManager.IMPORTANCE_DEFAULT))
            Notification.Builder(context, CHANNEL)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(context)
        }
        val body = notice.optString("body")
        // Opens the app, and says which notification did (see MainActivity).
        val open = PendingIntent.getActivity(
            context, 0,
            Intent(context, MainActivity::class.java).setAction(OPENED).setData(Uri.fromParts(SCHEME, id, null))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            IMMUTABLE,
        )
        builder.setSmallIcon(R.drawable.notice)
            .setContentTitle(notice.optString("title"))
            .setContentIntent(open)
            .setAutoCancel(true)
            .setShowWhen(true)
        if (body.isNotEmpty()) builder.setContentText(body).setStyle(Notification.BigTextStyle().bigText(body))
        // The id is the tag, so two ids can never collide as two numbers might.
        manager.notify(id, 0, builder.build())
    }

    // --- taps -----------------------------------------------------------------------------

    /** The id of the notification this intent opened the app through, if it is one. */
    fun openedBy(intent: Intent?): String? =
        intent?.takeIf { it.action == OPENED && it.data?.scheme == SCHEME }?.data?.schemeSpecificPart

    /** The player opened the app through this notification. */
    fun wasOpened(id: String) {
        opened.add(id)
        emit?.invoke("notification", JSONObject().put("id", id))
    }

    /** What the page has not been told about yet; asking empties the list. */
    fun takeOpened(): List<String> = opened.toList().also { opened.clear() }

    /** A fresh state for the contract suite (debug builds): only its own notifications go. */
    internal fun removeContractNotices(context: Context) {
        pending(context).filter { it.startsWith("contract-") }.forEach { cancel(context, it) }
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.activeNotifications.filter { it.tag?.startsWith("contract-") == true }
            .forEach { manager.cancel(it.tag, it.id) }
        opened.clear()
    }
}

// Hears an alarm (show the notification) and a boot (arm the alarms again). Enabled only in
// a build whose config declares `notifications`; not exported, so only the system and the
// app itself reach it.
class NoticeReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        try {
            when (intent.action) {
                Intent.ACTION_BOOT_COMPLETED -> Notices.rearm(context)
                Notices.FIRE -> intent.data?.schemeSpecificPart?.let { Notices.fire(context, it) }
            }
        } catch (e: BridgeError) {
            // The schedule could not be written: nothing a receiver can do about it.
        }
    }
}
