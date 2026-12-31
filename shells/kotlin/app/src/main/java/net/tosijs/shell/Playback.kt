// Native audio playback (`playback.*` in src/bridge.tjs, under backgroundAudio) on Android: the
// shell plays, and the page drives it through an object shaped like an audio element
// (src/playback.tjs), as in the Swift shell (Playback.swift), whose reports this matches event
// for event. The platform's MediaPlayer, no library: media3's ExoPlayer would add 446 KB to every
// app that declares background audio.
//
// Why: played by the shell, the app holds the audio (its audio focus, its MediaSession in
// Media.kt), the system's play and pause act on it at once with the page asleep or not, and a
// kept episode plays from its file (Downloads.kt). The mediaPlayback foreground service keeps the
// process while it plays (Media.kt), a partial wake lock keeps the CPU, and a Wi-Fi lock the
// stream, with the screen off.
//
// Reports go to the page as `playback` events, `{ events: [name], state }`. A report carries
// `seq`, the last page call this player had taken, so the page can tell a report made before
// its latest call (src/playback.tjs). Everything here runs on the main thread, where
// MediaPlayer, created there, calls back.

package net.tosijs.shell

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.PlaybackParams
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import java.io.File
import org.json.JSONArray
import org.json.JSONObject

object Playback {
    // What a source is, once the shell has checked it (Shell.playbackSource).
    sealed class Source {
        // A download, played from its file.
        class Kept(val file: File) : Source()
        // One of the app's own files, in the APK's assets.
        class Asset(val path: String) : Source()
        // An address the network allows; `check`: its redirects are followed and checked first,
        // since MediaPlayer would follow them unasked (where the network allows less than all
        // of https).
        class Remote(val url: String, val check: Boolean, val entries: List<String>, val cleartext: Boolean) : Source()
    }

    var emit: ((String, JSONObject) -> Unit)? = null
    // The activity is in front: reports four times a second; behind it, once a second.
    var inFront = true

    private val main = Handler(Looper.getMainLooper())
    private var context: Context? = null
    private var player: MediaPlayer? = null
    var src = ""
        private set
    private var remote = false
    private var prepared = false
    /** Asked to play (by the page or the system): it may still be preparing or buffering. */
    var wanted = false
        private set(value) {
            if (value && !field) sounded = false
            if (!value && field && sounded) stopped = System.currentTimeMillis()
            field = value
            hearHeadphones()
        }
    private val cause = PauseCause()
    // It has really played since it was last asked to: a play that failed, or was refused, heard nothing.
    private var sounded = false
    private var stopped: Long? = null
    /** When it stopped playing (null while it plays, or where it never has), for a page made again meanwhile. */
    val pausedAt: Long? get() = if (wanted) null else stopped
    // What it was made of, to make it again (`remake`), and when that was last done.
    private var opened: Source? = null
    private var remadeAt = 0L
    /** Where it was when it could last say: a player in error says 0, which the page took for the listener's place. */
    private var known = 0.0
    private var ended = false
    private var seeking = false
    // A place asked for before the player could take it (it must be prepared first).
    private var pendingSeek: Double? = null
    private var failure: JSONObject? = null
    private var duration: Double? = null
    private var live = false
    private var buffering = false
    private var rate = 1f
    private var volume = 1f
    private var ducked = false
    private var seq = 0
    private var loading = 0
    private var ticking = false
    private var lastTick = 0L
    private var wifi: WifiManager.WifiLock? = null

    /*
      Speech (backgroundAudio: 'speech': a podcast, an audiobook): its content type says so, and a
      short spoken prompt (directions, an assistant) pauses it instead of ducking it, as Android
      asks of speech (AudioFocusRequest.setWillPauseWhenDucked), which iOS's spoken-audio mode
      does there.
    */
    var speech = false
        set(value) {
            if (field != value) abandonFocus()
            field = value
        }
    private val attributes: AudioAttributes get() = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(if (speech) AudioAttributes.CONTENT_TYPE_SPEECH else AudioAttributes.CONTENT_TYPE_MUSIC)
        .build()

    val loaded: Boolean get() = src.isNotEmpty()

    // MARK: what the page asks

    fun taken(args: JSONObject) {
        (args.opt("seq") as? Number)?.toInt()?.let { seq = maxOf(seq, it) }
    }

    fun load(context: Context, src: String, source: Source) {
        this.context = context.applicationContext
        clear()
        this.src = src
        remote = source is Source.Remote
        wanted = false
        stopped = null
        cause.cleared()
        known = 0.0
        opened = null
        ended = false
        seeking = false
        pendingSeek = null
        failure = null
        duration = null
        live = false
        buffering = false
        val mine = ++loading
        if (source is Source.Remote && source.check) {
            Thread {
                val landed = landing(source.url, source.entries, source.cleartext)
                main.post {
                    if (loading != mine) return@post
                    landed.fold({ attach(Source.Remote(it, false, source.entries, source.cleartext)) }, { fail(it.code, it.message ?: "") })
                }
            }.start()
        } else {
            attach(source)
        }
    }

    fun play() {
        if (!loaded || failure != null) return
        if (ended) {
            ended = false
            seek(0.0)
        }
        if (!wanted) cause.cleared()
        wanted = true
        if (prepared) start()
        nowPlaying()
    }

    fun pause() {
        stop("page")
        // Paused in answer to something else, or already, its report crossing this call: the page takes it for
        // its own until told.
        if (cause.by != null && cause.by != "page") report()
    }

    /** Whether it was playing. */
    private fun stop(who: String, said: String? = null): Boolean {
        val was = wanted
        wanted = false
        player?.let { if (prepared && it.isPlaying) it.pause() }
        stopTicking()
        if (was) cause.stopped(who, said, System.currentTimeMillis())
        nowPlaying()
        return was
    }

    fun seek(position: Double) {
        ended = false
        seeking = true
        known = maxOf(0.0, position)
        val player = player
        if (player == null || !prepared) {
            pendingSeek = position
            return
        }
        pendingSeek = null
        val ms = (maxOf(0.0, position) * 1000).toLong()
        if (Build.VERSION.SDK_INT >= 26) player.seekTo(ms, MediaPlayer.SEEK_CLOSEST) else player.seekTo(ms.toInt())
    }

    fun setRate(value: Double) {
        rate = value.toFloat()
        // Speed set on a paused player would start it: it waits for play there.
        player?.let { if (prepared && it.isPlaying) speed(it) }
        nowPlaying()
    }

    fun setVolume(value: Double) {
        volume = value.coerceIn(0.0, 1.0).toFloat()
        applyVolume()
    }

    fun unload() {
        loading++
        clear()
        src = ""
        wanted = false
        stopped = null
        cause.cleared()
        known = 0.0
        opened = null
        ended = false
        seeking = false
        pendingSeek = null
        failure = null
        duration = null
        abandonFocus()
    }

    /**
     * The system's media server has died (it is started again by itself), and the player made in it with
     * it: a new one, with the same source, at the same place, playing on if it was. As the Swift shell's
     * remake.
     */
    fun remake() {
        val was = opened ?: return
        val at = position()
        val over = ended
        seeking = false
        pendingSeek = null
        remadeAt = System.currentTimeMillis()
        clear()
        failure = null
        buffering = false
        // At its end it only says so: sent there before it had played, MediaPlayer would not start again.
        // Nor is a live stream sent anywhere: refused, the player was in error with its server calling it
        // playing.
        if (over || live) known = at else seek(at)
        attach(was)
    }

    // MARK: what the system asks (Media.press): acted on at once, and told to the page

    fun playFromSystem() {
        if (!loaded || failure != null || wanted) return
        play()
        report("play")
    }

    fun pauseFromSystem(who: String = "command", said: String? = null) {
        if (!loaded || !wanted) return
        stop(who, said)
        report("pause")
    }

    /** The page has been told of the pause, and more is known of it now. */
    private fun retell() {
        if (loaded && !wanted) report()
    }

    // MARK: the headphones went (unplugged, or out of reach)

    /*
      Android moves the sound to the phone's own speaker and leaves the player playing, in a train or an
      office: pausing is the app's to do, on this notice (#6207). Heard for as long as it is asked to play,
      loading included, or will be when a call is over: what loads, or comes back, would start aloud.
    */
    private val headphones = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) headphonesGone()
        }
    }

    private var hearing = false

    private fun hearHeadphones() {
        val on = wanted || resumeOnGain
        val context = context ?: return
        // Taken off twice, Android throws.
        if (on == hearing) return
        hearing = on
        if (on) {
            context.registerReceiver(headphones, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY))
        } else {
            context.unregisterReceiver(headphones)
        }
    }

    fun headphonesGone() {
        cause.routeGone("ACTION_AUDIO_BECOMING_NOISY", System.currentTimeMillis())
        // Gone during a call, or a spoken prompt: what was to play on after it would play aloud.
        resumeOnGain = false
        if (!wanted) return
        pauseFromSystem("route")
        Media.tell("pause")
    }

    // MARK: state

    fun state(): JSONObject = JSONObject()
        .put("src", src)
        .put("position", position())
        .put("duration", duration ?: JSONObject.NULL)
        .put("live", live)
        .put("paused", !wanted)
        .put("ended", ended)
        .put("seeking", seeking)
        .put("readyState", readyState())
        .put("rate", rate.toDouble())
        .put("volume", volume.toDouble())
        .put("error", failure ?: JSONObject.NULL)
        .put("pausedAt", pausedAt ?: JSONObject.NULL)
        .put("pausedBy", cause.by ?: JSONObject.NULL)
        .put("pausedNote", cause.note ?: JSONObject.NULL)
        .put("interrupted", cause.interrupted)
        .put("seq", seq)

    fun position(): Double {
        pendingSeek?.let { return it }
        val player = player
        if (player == null || !prepared || failure != null || ended) return known
        // A player whose server has died still answers, and says 0. Only a load or a seek is ever at 0, and
        // each says so itself.
        if (!seeking) player.currentPosition.takeIf { it > 0 }?.let { known = it / 1000.0 }
        return known
    }

    private fun readyState(): Int = when {
        !prepared -> 0
        buffering && wanted -> 2
        else -> 4
    }

    // MARK: inside

    private fun attach(source: Source) {
        val context = context ?: return
        opened = source
        val made = MediaPlayer()
        made.setAudioAttributes(attributes)
        // The CPU stays awake while it plays with the screen off (the manifest asks for the
        // wake lock with backgroundAudio).
        if (context.checkSelfPermission(Manifest.permission.WAKE_LOCK) == PackageManager.PERMISSION_GRANTED) {
            made.setWakeMode(context, PowerManager.PARTIAL_WAKE_LOCK)
        }
        made.setOnPreparedListener { if (player === it) prepared(it) }
        made.setOnCompletionListener { if (player === it) reachedEnd() }
        made.setOnErrorListener { mp, what, extra ->
            if (player === mp) {
                // Once: a source that kills the server each time is one that can't be played.
                if (what == MediaPlayer.MEDIA_ERROR_SERVER_DIED && System.currentTimeMillis() - remadeAt > 30_000) remake()
                else fail(code(what, extra), "The audio could not be played (MediaPlayer $what, $extra).")
            }
            true
        }
        made.setOnInfoListener { mp, what, _ ->
            if (player === mp) {
                when (what) {
                    MediaPlayer.MEDIA_INFO_BUFFERING_START -> {
                        buffering = true
                        if (wanted) report("waiting")
                    }
                    MediaPlayer.MEDIA_INFO_BUFFERING_END -> {
                        buffering = false
                        if (wanted) report("playing")
                    }
                }
            }
            false
        }
        made.setOnSeekCompleteListener {
            if (player === it && pendingSeek == null) {
                seeking = false
                report("timeupdate", "seeked")
                nowPlaying()
            }
        }
        player = made
        try {
            when (source) {
                is Source.Kept -> made.setDataSource(source.file.path)
                is Source.Asset -> context.assets.openFd(source.path).use { made.setDataSource(it.fileDescriptor, it.startOffset, it.length) }
                is Source.Remote -> made.setDataSource(context, Uri.parse(source.url), emptyMap<String, String>())
            }
            applyVolume()
            made.prepareAsync()
        } catch (e: Exception) {
            fail(if (source is Source.Remote) 2 else 4, e.message ?: "The audio could not be opened.")
        }
    }

    private fun prepared(player: MediaPlayer) {
        prepared = true
        val length = player.duration
        duration = if (length > 0) length / 1000.0 else null
        live = remote && length < 0
        pendingSeek?.let { seek(it) }
        report("durationchange", "loadedmetadata", "loadeddata", "canplay", "canplaythrough")
        if (wanted) start()
        nowPlaying()
    }

    // Plays, once prepared: the audio focus first, then the speed (set on a paused player it
    // would start it, so it is set as it starts).
    private fun start() {
        val player = player ?: return
        if (!requestFocus()) {
            // Another app holds the audio (a call): not now.
            cause.interruptionBegan("AUDIOFOCUS_REQUEST_FAILED", System.currentTimeMillis())
            pauseFromSystem("interruption")
            return
        }
        player.start()
        sounded = true
        cause.heard()
        speed(player)
        holdWifi(true)
        startTicking()
        ended = false
        if (!buffering) report("playing")
        nowPlaying()
    }

    private fun speed(player: MediaPlayer) {
        try {
            player.playbackParams = PlaybackParams().setSpeed(rate).setPitch(1f)
        } catch (e: Exception) {
            // A source whose speed cannot change: it plays at its own.
        }
    }

    private fun clear() {
        stopTicking()
        holdWifi(false)
        player?.let {
            it.setOnPreparedListener(null)
            it.setOnCompletionListener(null)
            it.setOnErrorListener(null)
            it.setOnInfoListener(null)
            it.setOnSeekCompleteListener(null)
            try {
                it.release()
            } catch (e: Exception) {
                // Released already.
            }
        }
        player = null
        prepared = false
    }

    private fun reachedEnd() {
        known = position()
        ended = true
        wanted = false
        cause.stopped("end", null, System.currentTimeMillis())
        stopTicking()
        holdWifi(false)
        report("timeupdate", "pause", "ended")
        nowPlaying()
    }

    private fun fail(code: Int, message: String) {
        failure = JSONObject().put("code", code).put("message", message)
        if (wanted) cause.stopped("error", message, System.currentTimeMillis())
        wanted = false
        // Let go of, so that it calls back no more: a player in error refuses a pause with another error,
        // and a stream's page heard one every two milliseconds.
        clear()
        report("error")
        nowPlaying()
    }

    // An error as an audio element's code: 2 the network, 3 decoding, 4 the source.
    private fun code(what: Int, extra: Int): Int = when (extra) {
        MediaPlayer.MEDIA_ERROR_IO, MediaPlayer.MEDIA_ERROR_TIMED_OUT -> 2
        MediaPlayer.MEDIA_ERROR_MALFORMED -> 3
        MediaPlayer.MEDIA_ERROR_UNSUPPORTED -> 4
        else -> if (what == MediaPlayer.MEDIA_ERROR_SERVER_DIED || remote) 2 else 4
    }

    private val tickRunnable = object : Runnable {
        override fun run() {
            if (!ticking) return
            tick()
            main.postDelayed(this, 250)
        }
    }

    // The first report at once, as it starts (AVPlayer's periodic observer does the same).
    private fun startTicking() {
        if (ticking) return
        ticking = true
        lastTick = 0
        main.post(tickRunnable)
    }

    private fun stopTicking() {
        ticking = false
        main.removeCallbacks(tickRunnable)
    }

    private fun tick() {
        val player = player ?: return
        if (!loaded || !wanted || seeking || !prepared || !player.isPlaying) return
        val now = System.currentTimeMillis()
        if (!inFront && now - lastTick < 1000) return
        lastTick = now
        report("timeupdate")
    }

    private fun report(vararg events: String) {
        emit?.invoke("playback", JSONObject().put("events", JSONArray(events.toList())).put("state", state()))
    }

    private fun nowPlaying() {
        val context = context ?: return
        Media.times(context, position(), duration, rate.toDouble(), wanted)
    }

    private fun applyVolume() {
        val level = if (ducked) volume * 0.2f else volume
        player?.setVolume(level, level)
    }

    // A stream keeps the Wi-Fi up with the screen off.
    private fun holdWifi(on: Boolean) {
        val context = context ?: return
        if (on && remote) {
            if (context.checkSelfPermission(Manifest.permission.WAKE_LOCK) != PackageManager.PERMISSION_GRANTED) return
            val lock = wifi ?: context.getSystemService(WifiManager::class.java)
                ?.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "tosijs-native:playback")
                ?.apply { setReferenceCounted(false) }
            wifi = lock
            lock?.acquire()
        } else {
            wifi?.let { if (it.isHeld) it.release() }
        }
    }

    // MARK: audio focus: the app's turn to play, which another app or a call can take

    private var focus: AudioFocusRequest? = null
    private var hasFocus = false
    private var resumeOnGain = false
        set(value) {
            field = value
            hearHeadphones()
        }
    private val focusListener = AudioManager.OnAudioFocusChangeListener { change -> main.post { focusChanged(change) } }

    private fun requestFocus(): Boolean {
        if (hasFocus) return true
        val manager = context?.getSystemService(AudioManager::class.java) ?: return true
        val result = if (Build.VERSION.SDK_INT >= 26) {
            val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(attributes)
                .setWillPauseWhenDucked(speech)
                .setOnAudioFocusChangeListener(focusListener, main)
                .build()
            focus = request
            manager.requestAudioFocus(request)
        } else {
            @Suppress("DEPRECATION")
            manager.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN)
        }
        hasFocus = result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        return hasFocus
    }

    private fun abandonFocus() {
        if (!hasFocus) return
        hasFocus = false
        resumeOnGain = false
        val manager = context?.getSystemService(AudioManager::class.java) ?: return
        if (Build.VERSION.SDK_INT >= 26) {
            focus?.let { manager.abandonAudioFocusRequest(it) }
        } else {
            @Suppress("DEPRECATION")
            manager.abandonAudioFocus(focusListener)
        }
    }

    /*
      Another app took the audio, or gave it back. Taken for good (another player): paused, and
      the page told as by the system's pause button. Taken for a while (a call, a navigation
      prompt): paused, and played again when it comes back, if it was playing. Asked to duck:
      quieter meanwhile. As the Swift shell passes on an audio session's interruption.
    */
    fun focusChanged(change: Int) {
        when (change) {
            // Nothing ever says that this one is over.
            AudioManager.AUDIOFOCUS_LOSS -> {
                focusTaken("AUDIOFOCUS_LOSS", false)
                abandonFocus()
            }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> focusTaken("AUDIOFOCUS_LOSS_TRANSIENT", true)
            // Speech pauses for a prompt, to play on after it; anything else plays on quieter.
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> if (speech) {
                focusTaken("AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK", true)
            } else {
                ducked = true
                applyVolume()
            }
            AudioManager.AUDIOFOCUS_GAIN -> {
                ducked = false
                applyVolume()
                val resumes = resumeOnGain
                resumeOnGain = false
                if (cause.interruptionEnded(resumes)) retell()
                if (resumes) {
                    playFromSystem()
                    Media.tell("play")
                }
            }
        }
    }

    private fun focusTaken(said: String, forAWhile: Boolean) {
        cause.interruptionBegan(said, System.currentTimeMillis())
        if (!forAWhile) resumeOnGain = false
        if (!wanted) return retell()
        resumeOnGain = forAWhile
        pauseFromSystem("interruption")
        Media.tell("pause")
    }

    /*
      Where an address lands, each redirect held to the network as a download's are
      (openChecked), before MediaPlayer is given it: MediaPlayer follows redirects by itself,
      unasked. Only the answer's headers are waited for (two bytes asked for; the body is never
      read). Blocking: call it off the main thread.
    */
    private class Failed(val code: Int, message: String) : Exception(message)

    private fun landing(url: String, entries: List<String>, cleartext: Boolean): Result<String> = try {
        val opened = openChecked(url, entries, cleartext, "bytes=0-1")
        if (opened == null) {
            Result.failure(Failed(4, "It redirected to an address the config's network does not allow."))
        } else {
            val (connection, _) = opened
            val landed = connection.url.toString()
            connection.disconnect()
            if (allowedMediaLink(landed, entries, cleartext)) Result.success(landed)
            else Result.failure(Failed(4, "It redirected to $landed, which the config's network does not allow."))
        }
    } catch (e: Exception) {
        Result.failure(Failed(2, e.message ?: e.javaClass.simpleName))
    }

    private val Throwable.code: Int get() = (this as? Failed)?.code ?: 2
}
