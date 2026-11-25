// The media3 flavour: what androidx.media3's session costs when the page is the player.
// media3 wants a Player to wrap, so the page stands behind a SimpleBasePlayer that plays
// nothing itself: it reports the page's state and passes commands to the page. The library
// then owns the session, the notification and the foreground service.
//   opts: m3   start it (the page must be playing: the service goes to the foreground)
package net.tosijs.spike.background

import android.content.ComponentName
import android.content.Context
import android.os.Looper
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.common.SimpleBasePlayer
import androidx.media3.session.MediaController
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import org.json.JSONObject

object Extras {
    fun onCreate(context: Context, opts: Set<String>, jobq: String) {
        if ("m3" !in opts) return
        // Connecting a controller is what starts a MediaSessionService.
        val token = SessionToken(context, ComponentName(context, M3Service::class.java))
        val future = MediaController.Builder(context, token).buildAsync()
        future.addListener({ log("media3: controller connected, playing=${future.get().isPlaying}") }, context.mainExecutor)
        log("media3: connecting (jobq=$jobq)")
    }
}

class PagePlayer(looper: Looper) : SimpleBasePlayer(looper) {
    private var playing = true
    private var track = 1

    private fun tell(action: String) {
        log("media3: the system says $action")
        MainActivity.live?.emit("media", JSONObject().put("action", action))
    }

    override fun getState(): State = State.Builder()
        .setAvailableCommands(
            Player.Commands.Builder().addAll(
                Player.COMMAND_PLAY_PAUSE, Player.COMMAND_SEEK_TO_NEXT, Player.COMMAND_SEEK_TO_PREVIOUS,
                Player.COMMAND_STOP, Player.COMMAND_GET_CURRENT_MEDIA_ITEM, Player.COMMAND_GET_METADATA,
            ).build()
        )
        .setPlayWhenReady(playing, Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST)
        .setPlaybackState(Player.STATE_READY)
        .setPlaylist(
            listOf(
                MediaItemData.Builder("track").setMediaItem(
                    MediaItem.Builder().setMediaId("track").setMediaMetadata(
                        MediaMetadata.Builder().setTitle("Track $track").setArtist("Spike").build()
                    ).build()
                ).build()
            )
        )
        .build()

    override fun handleSetPlayWhenReady(playWhenReady: Boolean): ListenableFuture<*> {
        playing = playWhenReady
        tell(if (playWhenReady) "play" else "pause")
        return Futures.immediateVoidFuture()
    }

    override fun handleSeek(mediaItemIndex: Int, positionMs: Long, seekCommand: Int): ListenableFuture<*> {
        if (seekCommand == Player.COMMAND_SEEK_TO_NEXT) track++ else track--
        tell(if (seekCommand == Player.COMMAND_SEEK_TO_NEXT) "next" else "previous")
        return Futures.immediateVoidFuture()
    }

    override fun handleStop(): ListenableFuture<*> {
        playing = false
        tell("stop")
        return Futures.immediateVoidFuture()
    }
}

class M3Service : MediaSessionService() {
    private var session: MediaSession? = null

    override fun onCreate() {
        super.onCreate()
        session = MediaSession.Builder(this, PagePlayer(Looper.getMainLooper())).build()
        log("media3: service created")
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session

    override fun onDestroy() {
        session?.run {
            player.release()
            release()
        }
        session = null
        super.onDestroy()
    }
}
