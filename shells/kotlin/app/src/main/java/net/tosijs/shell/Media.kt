// Background audio (`media.*` in src/bridge.tjs) on Android: this tells the system what is
// playing, with the platform's MediaSession and a MediaStyle notification (no library: media3
// would add 446 KB), and carries the system's buttons back to the page as `media` events. The
// shell's own player (Playback.kt, native.media.audio()) is told its play and pause at once,
// and gives the session its position and speed: the page's account would be late with the page
// asleep. A foreground service of type mediaPlayback keeps the app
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
    // The skips' seconds (null: next and previous instead).
    private var skipBack: Double? = null
    private var skipForward: Double? = null
    // The artwork asked for last (fetched once, not on every update), and the one drawn, with its address
    // and what it was drawn for. A picture stays while the same thing is given another (an episode's own
    // after its show's), and goes with the thing it was drawn for. As NowPlaying in the Swift shell.
    @Volatile private var artworkUrl: String? = null
    private var artwork: Bitmap? = null
    private var artworkShown: String? = null
    private var artworkFor = emptyList<String>()
    private var described = emptyList<String>()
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

    // What the session last said: kept, so the shell's player can move its clock on its own.
    private var actions = 0L
    private var hasSkips = false
    private var position = 0L
    private var rate = 1f

    // The page hears one of the system's buttons.
    internal fun tell(command: String, position: Double? = null) {
        val payload = JSONObject().put("command", command)
        if (position != null) payload.put("position", position)
        emit?.invoke("media", payload)
    }

    /*
      One of the system's buttons (a headset, the notification, a car): play and pause act on
      the shell's player at once, since the page may be asleep (it hears when it wakes), and
      every button reaches the page as a `media` event, so it keeps its own account. Seeking,
      skipping, next and previous are the page's to decide. As NowPlaying.press in the Swift
      shell. `tellPage`: the page to tell, where no update has named one yet (the harness).
    */
    fun press(command: String, position: Double? = null, tellPage: ((String, JSONObject) -> Unit)? = null) {
        when (command) {
            "play" -> Playback.playFromSystem()
            "pause", "stop" -> Playback.pauseFromSystem()
            "toggle" -> {
                val playing = if (Playback.loaded) Playback.wanted else this.playing
                return press(if (playing) "pause" else "play", null, tellPage)
            }
        }
        if (emit == null && tellPage != null) emit = tellPage
        tell(command, position)
    }

    /** What is playing. Answers "background" while the service keeps it playing on. */
    fun update(context: Context, args: JSONObject, entries: List<String>, tellPage: (String, JSONObject) -> Unit): String {
        val app = context.applicationContext
        emit = tellPage
        val held = session ?: MediaSession(app, "tosijs-native").apply {
            setCallback(object : MediaSession.Callback() {
                override fun onPlay() = press("play")
                override fun onPause() = press("pause")
                override fun onSkipToNext() = press("next")
                override fun onSkipToPrevious() = press("previous")
                override fun onStop() = press("stop")
                override fun onSeekTo(position: Long) = press("seek", position / 1000.0)
                // A headset's or a car's skip, and the media controls' buttons (custom actions).
                override fun onRewind() = press("skipBackward", skipBack ?: 15.0)
                override fun onFastForward() = press("skipForward", skipForward ?: 15.0)
                override fun onCustomAction(action: String, extras: android.os.Bundle?) {
                    if (action == SKIP_BACK) press("skipBackward", skipBack ?: 15.0)
                    if (action == SKIP_FORWARD) press("skipForward", skipForward ?: 15.0)
                }
            })
            isActive = true
        }.also { session = it }
        title = args.optString("title")
        artist = args.optString("artist", "")
        // The shell's player knows whether it plays, and where, better than the page's last word.
        val native = Playback.loaded
        playing = if (native) Playback.wanted else args.optBoolean("playing")
        lastArgs = args
        val skip = args.optJSONObject("skip")
        skipBack = skip?.optDouble("back")?.takeIf { !it.isNaN() }
        skipForward = skip?.optDouble("forward")?.takeIf { !it.isNaN() }
        val wanted = args.optString("artwork", "").ifEmpty { null }
        described = listOf("title", "artist", "album").map { args.optString(it, "") }
        if (wanted != null && artworkShown == wanted) artworkFor = described
        if (wanted == null || artworkFor != described) {
            artwork = null
            artworkShown = null
        }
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
        this.actions = actions
        hasSkips = skip != null
        rate = args.optDouble("rate", 1.0).toFloat()
        position = ((if (native) Playback.position() else args.optDouble("position", 0.0)) * 1000).toLong()
        publish()
        if (wanted == null) artworkUrl = null else if (wanted != artworkUrl) fetchArtwork(app, wanted, entries)
        keepPlaying(app)
        return if (running) "background" else "foreground"
    }

    // The session's state, from what it last heard.
    private fun publish() {
        val held = session ?: return
        val state = PlaybackState.Builder().setActions(actions)
            .setState(if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, position, if (playing) rate else 0f)
        if (hasSkips) {
            state.addCustomAction(
                PlaybackState.CustomAction.Builder(SKIP_BACK, "Back ${(skipBack ?: 15.0).toInt()} seconds", android.R.drawable.ic_media_rew).build(),
            )
            state.addCustomAction(
                PlaybackState.CustomAction.Builder(SKIP_FORWARD, "Forward ${(skipForward ?: 15.0).toInt()} seconds", android.R.drawable.ic_media_ff).build(),
            )
        }
        held.setPlaybackState(state.build())
    }

    // Playing: the mediaPlayback service keeps the app from being frozen, started while Android
    // allows it (from the foreground, or from the system's own media buttons); and the
    // notification follows.
    private fun keepPlaying(app: Context) {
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
    }

    /**
     * The shell's player moved (played, paused, sought, changed speed, learned its length): the
     * session's clock follows, whatever the page last said, and playing keeps the service.
     */
    fun times(context: Context, position: Double, duration: Double?, rate: Double, playing: Boolean) {
        this.playing = playing
        this.position = (position * 1000).toLong()
        this.rate = rate.toFloat()
        if (session == null) return
        if (duration != null && !lastArgs.has("duration")) {
            lastArgs.put("duration", duration)
            session?.setMetadata(metadata(lastArgs))
        }
        publish()
        if (built(context)) keepPlaying(context.applicationContext)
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

    // The artwork, fetched by the shell under the rules every picture is (Pictures.kt), then shown if it is
    // still what is wanted.
    private fun fetchArtwork(context: Context, address: String, entries: List<String>) {
        artworkUrl = address
        Pictures.get(context, address, entries, wanted = { artworkUrl == address }) { image ->
            main.post {
                if (artworkUrl != address) return@post
                if (image == null) {
                    // Asked for again by a later update (Pictures says when it may be).
                    artworkUrl = null
                    return@post
                }
                artwork = image
                artworkShown = address
                artworkFor = described
                session?.setMetadata(metadata(lastArgs))
                if (running) context.getSystemService(NotificationManager::class.java).notify(NOTIFICATION, notification(context))
            }
        }
    }

    fun stop(context: Context) {
        val app = context.applicationContext
        app.stopService(Intent(app, MediaService::class.java))
        app.getSystemService(NotificationManager::class.java).cancel(NOTIFICATION)
        session?.release()
        session = null
        running = false
        playing = false
        artworkUrl = null
        artwork = null
        artworkShown = null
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
