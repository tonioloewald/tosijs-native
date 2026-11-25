// The wm flavour: the same periodic work as PollJob, through androidx.work.
//   opts: wm=periodic   a PeriodicWorkRequest every 15 minutes (the least it allows)
//         wm=short      asks for 1 minute, to see what WorkManager does with it
//         wm=cancel     cancels it
// The worker is a ListenableWorker, not a Worker: `startWork` is called on the main thread,
// which is where a web view must be made; `Worker.doWork` runs on a background executor.
package net.tosijs.spike.background

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.concurrent.futures.CallbackToFutureAdapter
import androidx.work.Data
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ListenableWorker
import androidx.work.PeriodicWorkRequest
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.google.common.util.concurrent.ListenableFuture
import java.util.concurrent.TimeUnit

object Extras {
    fun onCreate(context: Context, opts: Set<String>, jobq: String) {
        val kind = opts.firstOrNull { it.startsWith("wm=") }?.substringAfter('=') ?: return
        val manager = WorkManager.getInstance(context)
        if (kind == "cancel") {
            manager.cancelUniqueWork("poll")
            return log("work cancelled")
        }
        val minutes = if (kind == "short") 1L else 15L
        val request = PeriodicWorkRequest.Builder(PollWorker::class.java, minutes, TimeUnit.MINUTES)
            .setInputData(Data.Builder().putString("q", jobq).build()).build()
        manager.enqueueUniquePeriodicWork("poll", ExistingPeriodicWorkPolicy.UPDATE, request)
        log("work enqueued kind=$kind asked=${minutes}min interval=${request.workSpec.intervalDuration}ms flex=${request.workSpec.flexDuration}ms")
    }
}

class PollWorker(context: Context, params: WorkerParameters) : ListenableWorker(context, params) {
    private var page: Page? = null

    override fun startWork(): ListenableFuture<Result> = CallbackToFutureAdapter.getFuture { completer ->
        val started = SystemClock.elapsedRealtime()
        log(
            "work.start thread=${Thread.currentThread().name} mainLooper=${Looper.myLooper() == Looper.getMainLooper()} " +
                "activityPageAlive=${MainActivity.live != null} attempt=$runAttemptCount"
        )
        page = Page(applicationContext, "work", "job.html?${inputData.getString("q") ?: ""}", mixed = true) { _, _, _, _ -> false }.also {
            it.jobDone = { result ->
                log("work.done after ${SystemClock.elapsedRealtime() - started}ms $result")
                Notify.post(applicationContext, "work", "Work finished", result.optString("summary"))
                it.destroy()
                page = null
                completer.set(Result.success())
            }
        }
        "PollWorker"
    }

    override fun onStopped() {
        val reason = if (Build.VERSION.SDK_INT >= 31) stopReason else -1
        log("work.stopped thread=${Thread.currentThread().name} stopReason=$reason")
        Handler(Looper.getMainLooper()).post {
            page?.destroy()
            page = null
        }
    }
}
