// B.3: what gives the page a media notification with no library: the platform's
// android.media.session.MediaSession, a Notification.MediaStyle notification, and (B.1c) a
// foreground service of type mediaPlayback that does nothing but exist. The page plays the
// audio; this file only tells the system about it and carries the system's buttons back to
// the page as `media` events.

package net.tosijs.spike.background

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.IBinder
import org.json.JSONObject

object Notify {
    fun channel(context: Context, id: String, importance: Int) {
        if (Build.VERSION.SDK_INT >= 26) {
            context.getSystemService(NotificationManager::class.java)
                .createNotificationChannel(NotificationChannel(id, id, importance))
        }
    }

    fun post(context: Context, tag: String, title: String, body: String) {
        channel(context, "results", NotificationManager.IMPORTANCE_DEFAULT)
        val notification = Notification.Builder(context, "results").setSmallIcon(R.drawable.notice)
            .setContentTitle(title).setContentText(body).setStyle(Notification.BigTextStyle().bigText(body)).build()
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.notify(tag, 0, notification)
        log("notification posted tag=$tag enabled=${manager.areNotificationsEnabled()} title=$title")
    }
}

// B.4: something else takes the audio focus (a call, a navigation prompt, another player).
// A second listener in the same app is a second client to the system, so the web view's own
// focus is lost exactly as it would be to another app.
object Focus {
    private var request: AudioFocusRequest? = null

    fun take(context: Context, kind: String = "transient"): String {
        release(context)
        val gain = when (kind) {
            "duck" -> AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK
            "gain" -> AudioManager.AUDIOFOCUS_GAIN
            else -> AudioManager.AUDIOFOCUS_GAIN_TRANSIENT
        }
        val made = AudioFocusRequest.Builder(gain)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE).build())
            .setOnAudioFocusChangeListener { log("the interrupter's own focus changed: $it") }
            .build()
        request = made
        return "requestAudioFocus($kind) = ${context.getSystemService(AudioManager::class.java).requestAudioFocus(made)} (1 is granted)"
    }

    fun release(context: Context): String {
        val made = request ?: return "nothing held"
        request = null
        return "abandonAudioFocusRequest = ${context.getSystemService(AudioManager::class.java).abandonAudioFocusRequest(made)}"
    }
}

class Playback : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try {
            val notification = notification(this)
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
            } else {
                startForeground(ID, notification)
            }
            log("playback: the service is in the foreground (mediaPlayback)")
        } catch (e: Exception) {
            log("playback: startForeground threw $e")
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        log("playback: the service is destroyed")
        super.onDestroy()
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        log("playback: onTaskRemoved (the player swiped the app away)")
    }

    companion object {
        private const val ID = 7
        private var session: MediaSession? = null
        private var page: Page? = null
        private var title = ""
        private var artist = ""
        private var playing = false
        private var position = 0L
        private var duration = 0L

        private fun tell(action: String, more: JSONObject = JSONObject()) {
            log("playback: the system says $action $more")
            page?.emit("media", more.put("action", action))
        }

        /** The page has started playing: a session, a notification, and a service if asked. */
        fun start(from: Page, args: JSONObject): String {
            val context = from.context.applicationContext
            page = from
            if (session == null) {
                session = MediaSession(context, "spike").apply {
                    setCallback(object : MediaSession.Callback() {
                        override fun onPlay() = tell("play")
                        override fun onPause() = tell("pause")
                        override fun onSkipToNext() = tell("next")
                        override fun onSkipToPrevious() = tell("previous")
                        override fun onStop() = tell("stop")
                        override fun onSeekTo(pos: Long) = tell("seek", JSONObject().put("position", pos))
                    })
                    isActive = true
                }
            }
            state(context, args)
            if (!args.optBoolean("fgs")) return "session"
            return try {
                context.startForegroundService(Intent(context, Playback::class.java))
                "service"
            } catch (e: Exception) {
                // Android 12 and later: ForegroundServiceStartNotAllowedException from the background.
                log("playback: startForegroundService threw $e")
                "refused: $e"
            }
        }

        /** The page's state changed: tell the session, and redraw the notification. */
        fun state(context: Context, args: JSONObject) {
            val held = session ?: return
            title = args.optString("title", title)
            artist = args.optString("artist", artist)
            playing = args.optBoolean("playing", playing)
            position = (args.optDouble("position", position / 1000.0) * 1000).toLong()
            duration = (args.optDouble("duration", duration / 1000.0) * 1000).toLong()
            held.setMetadata(
                MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, title)
                    .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
                    .putLong(MediaMetadata.METADATA_KEY_DURATION, duration).build()
            )
            val actions = PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
                PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or
                PlaybackState.ACTION_STOP or PlaybackState.ACTION_SEEK_TO
            held.setPlaybackState(
                PlaybackState.Builder().setActions(actions)
                    .setState(if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, position, if (playing) 1f else 0f)
                    .build()
            )
            context.getSystemService(NotificationManager::class.java).notify(ID, notification(context))
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, Playback::class.java))
            context.getSystemService(NotificationManager::class.java).cancel(ID)
            session?.release()
            session = null
        }

        // Since Android 13 the system draws the buttons from the session's PlaybackState
        // actions, so the notification needs no actions of its own.
        private fun notification(context: Context): Notification {
            Notify.channel(context, "playback", NotificationManager.IMPORTANCE_LOW)
            val builder = Notification.Builder(context, "playback").setSmallIcon(R.drawable.notice)
                .setContentTitle(title).setContentText(artist)
                .setVisibility(Notification.VISIBILITY_PUBLIC).setOngoing(playing)
            session?.let { builder.setStyle(Notification.MediaStyle().setMediaSession(it.sessionToken)) }
            return builder.build()
        }
    }
}
