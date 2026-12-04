// Background audio (`media.*` in src/bridge.tjs) on Android. The page plays the audio; this
// tells the system what is playing, with the platform's MediaSession and a MediaStyle
// notification (no library: media3 would add 446 KB), and carries the system's buttons back
// to the page as `media` events. A foreground service of type mediaPlayback keeps the app
// from being frozen while it plays; without one, audio stops when Android freezes the app,
// 70 s after the player leaves it, or 21 s if they open another app
// (spikes/background-android.md). The service is in the manifest only for an app whose config
// declares backgroundAudio.
//
// Android lets an app start the service only while it is in front (or from the system's own
// media buttons), so the page calls `media.update` when the player presses play. Play allows
// it only for playback the player started: a game's soundtrack does not qualify.

package net.tosijs.shell

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import org.json.JSONObject

class MediaService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val notification = Media.notification(this)
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(Media.NOTIFICATION, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else {
            startForeground(Media.NOTIFICATION, notification)
        }
        return START_NOT_STICKY
    }
}

object Media {
    internal const val NOTIFICATION = 7
    private const val CHANNEL = "playback"
    private var session: MediaSession? = null
    private var running = false
    private var title = ""
    private var artist = ""
    private var playing = false
    // The skips' seconds (null: next and previous instead), and the artwork shown, by address.
    private var skipBack: Double? = null
    private var skipForward: Double? = null
    private var artworkUrl: String? = null
    private var artwork: Bitmap? = null
    private var lastArgs = JSONObject()
    private val main = Handler(Looper.getMainLooper())

    // The page to tell about the system's buttons (set by each update).
    private var emit: ((String, JSONObject) -> Unit)? = null

    // The service exists only in an app that declares backgroundAudio.
    fun built(context: Context): Boolean = try {
        context.packageManager.getServiceInfo(ComponentName(context, MediaService::class.java), 0).enabled
    } catch (e: PackageManager.NameNotFoundException) {
        false
    }

    private fun tell(command: String, position: Double? = null) {
        val payload = JSONObject().put("command", command)
        if (position != null) payload.put("position", position)
        emit?.invoke("media", payload)
    }

    /** What is playing. Answers "background" while the service keeps it playing on. */
    fun update(context: Context, args: JSONObject, tellPage: (String, JSONObject) -> Unit): String {
        val app = context.applicationContext
        emit = tellPage
        val held = session ?: MediaSession(app, "tosijs-native").apply {
            setCallback(object : MediaSession.Callback() {
                override fun onPlay() = tell("play")
                override fun onPause() = tell("pause")
                override fun onSkipToNext() = tell("next")
                override fun onSkipToPrevious() = tell("previous")
                override fun onStop() = tell("stop")
                override fun onSeekTo(position: Long) = tell("seek", position / 1000.0)
                // A headset's or a car's skip, and the media controls' buttons (custom actions).
                override fun onRewind() = tell("skipBackward", skipBack ?: 15.0)
                override fun onFastForward() = tell("skipForward", skipForward ?: 15.0)
                override fun onCustomAction(action: String, extras: android.os.Bundle?) {
                    if (action == SKIP_BACK) tell("skipBackward", skipBack ?: 15.0)
                    if (action == SKIP_FORWARD) tell("skipForward", skipForward ?: 15.0)
                }
            })
            isActive = true
        }.also { session = it }
        title = args.optString("title")
        artist = args.optString("artist", "")
        playing = args.optBoolean("playing")
        lastArgs = args
        val skip = args.optJSONObject("skip")
        skipBack = skip?.optDouble("back")?.takeIf { !it.isNaN() }
        skipForward = skip?.optDouble("forward")?.takeIf { !it.isNaN() }
        held.setMetadata(metadata(args))
        // Since Android 13 the system draws the buttons from these actions, and from the custom
        // actions where next and previous are not offered: a podcast's skips.
        var actions = PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
            PlaybackState.ACTION_STOP or PlaybackState.ACTION_SEEK_TO
        actions = actions or if (skip != null) {
            PlaybackState.ACTION_REWIND or PlaybackState.ACTION_FAST_FORWARD
        } else {
            PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS
        }
        val rate = args.optDouble("rate", 1.0).toFloat()
        val position = (args.optDouble("position", 0.0) * 1000).toLong()
        val state = PlaybackState.Builder().setActions(actions)
            .setState(if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, position, if (playing) rate else 0f)
        if (skip != null) {
            state.addCustomAction(
                PlaybackState.CustomAction.Builder(SKIP_BACK, "Back ${(skipBack ?: 15.0).toInt()} seconds", android.R.drawable.ic_media_rew).build(),
            )
            state.addCustomAction(
                PlaybackState.CustomAction.Builder(SKIP_FORWARD, "Forward ${(skipForward ?: 15.0).toInt()} seconds", android.R.drawable.ic_media_ff).build(),
            )
        }
        held.setPlaybackState(state.build())
        val wanted = args.optString("artwork", "").ifEmpty { null }
        if (wanted == null) {
            artworkUrl = null
            artwork = null
        } else if (wanted != artworkUrl) {
            fetchArtwork(app, wanted)
        }
        if (playing && !running) {
            try {
                app.startForegroundService(Intent(app, MediaService::class.java))
                running = true
            } catch (e: Exception) {
                // Android 12 and later: not allowed from the background (the player is not
                // here, or the page called too late). It plays while the app is in front.
            }
        }
        if (running) app.getSystemService(NotificationManager::class.java).notify(NOTIFICATION, notification(app))
        return if (running) "background" else "foreground"
    }

    private const val SKIP_BACK = "tosijs.skip.back"
    private const val SKIP_FORWARD = "tosijs.skip.forward"

    private fun metadata(args: JSONObject): MediaMetadata {
        val metadata = MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, args.optString("title"))
            .putString(MediaMetadata.METADATA_KEY_ARTIST, args.optString("artist", ""))
        if (args.has("album")) metadata.putString(MediaMetadata.METADATA_KEY_ALBUM, args.optString("album"))
        if (args.has("duration")) metadata.putLong(MediaMetadata.METADATA_KEY_DURATION, (args.optDouble("duration") * 1000).toLong())
        artwork?.let { metadata.putBitmap(MediaMetadata.METADATA_KEY_ART, it) }
        return metadata.build()
    }

    // The artwork, fetched off the main thread (the page and the shell both checked the
    // address is in the config's network), scaled down, then shown if still what is playing.
    private fun fetchArtwork(context: Context, address: String) {
        artworkUrl = address
        artwork = null
        Thread {
            val image = try {
                val connection = java.net.URL(address).openConnection() as javax.net.ssl.HttpsURLConnection
                connection.connectTimeout = 15000
                connection.readTimeout = 15000
                val bytes = connection.inputStream.use { it.readBytes() }
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
                var sample = 1
                // Small: the session's metadata crosses processes, where a big bitmap is refused.
                while (bounds.outWidth / sample > 512 || bounds.outHeight / sample > 512) sample *= 2
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
            } catch (e: Exception) {
                null
            }
            main.post {
                if (image == null || artworkUrl != address) return@post
                artwork = image
                session?.setMetadata(metadata(lastArgs))
                if (running) context.getSystemService(NotificationManager::class.java).notify(NOTIFICATION, notification(context))
            }
        }.start()
    }

    fun stop(context: Context) {
        val app = context.applicationContext
        app.stopService(Intent(app, MediaService::class.java))
        app.getSystemService(NotificationManager::class.java).cancel(NOTIFICATION)
        session?.release()
        session = null
        running = false
        playing = false
    }

    internal fun notification(context: Context): Notification {
        if (Build.VERSION.SDK_INT >= 26) {
            context.getSystemService(NotificationManager::class.java)
                .createNotificationChannel(NotificationChannel(CHANNEL, "Playing", NotificationManager.IMPORTANCE_LOW))
        }
        val builder = Notification.Builder(context, CHANNEL).setSmallIcon(R.drawable.notice)
            .setContentTitle(title).setContentText(artist).setLargeIcon(artwork)
            .setVisibility(Notification.VISIBILITY_PUBLIC).setOngoing(playing)
        context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
            builder.setContentIntent(
                android.app.PendingIntent.getActivity(context, 0, it, android.app.PendingIntent.FLAG_IMMUTABLE),
            )
        }
        session?.let { builder.setStyle(Notification.MediaStyle().setMediaSession(it.sessionToken)) }
        return builder.build()
    }
}
