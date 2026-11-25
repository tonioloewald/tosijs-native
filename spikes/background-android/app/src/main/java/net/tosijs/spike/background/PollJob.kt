// A.1: periodic work with the platform's own JobScheduler and no library. The job makes a
// web view from the application context (no activity, no window), loads job.html from the
// APK, and finishes when the page says `job.done`; the result becomes a notification.
//
// Job extras, set when it is scheduled (MainActivity, from `opts` and `jobq`):
//   q        the job page's query string (job.js reads it)
//   reuse=1  if the activity's page is alive, send it a `job` event instead of loading another
//   offmain=1  try to make the web view on a thread of our own, to see what it says
//   mixed=1  let the job's https page fetch the http test server

package net.tosijs.spike.background

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.os.HandlerThread
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.os.Process
import android.os.SystemClock
import org.json.JSONObject

object Jobs {
    const val ID = 1

    fun schedule(context: Context, opts: Set<String>, q: String) {
        val kind = opts.firstOrNull { it.startsWith("job=") }?.substringAfter('=') ?: return
        val extras = PersistableBundle().apply {
            putString("q", q)
            putInt("reuse", if ("reuse" in opts) 1 else 0)
            putInt("offmain", if ("offmain" in opts) 1 else 0)
            putInt("mixed", if ("mixed" in opts) 1 else 0)
        }
        val builder = JobInfo.Builder(ID, ComponentName(context, PollJob::class.java)).setExtras(extras)
        when (kind) {
            "periodic" -> builder.setPeriodic(15 * 60_000L) // flex = period: may run at once, and it does
            "late" -> builder.setPeriodic(15 * 60_000L, 5 * 60_000L) // only in the last 5 minutes of each period
            "short" -> builder.setPeriodic(60_000L) // under the minimum: what does the system make of it?
            "net" -> builder.setPeriodic(15 * 60_000L).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            "soon" -> builder.setMinimumLatency(30_000L) // one run, 30 s from now, nobody forcing it
            else -> builder.setMinimumLatency(3_600_000L) // "once": runs only when forced
        }
        if ("persisted" in opts) builder.setPersisted(true)
        val info = builder.build()
        val result = context.getSystemService(JobScheduler::class.java).schedule(info)
        log(
            "job scheduled kind=$kind result=$result (1 is success) periodic=${info.isPeriodic} interval=${info.intervalMillis}ms " +
                "flex=${info.flexMillis}ms minPeriod=${JobInfo.getMinPeriodMillis()}ms minFlex=${JobInfo.getMinFlexMillis()}ms persisted=${info.isPersisted}"
        )
    }
}

class PollJob : JobService() {
    private var page: Page? = null
    private var started = 0L
    private fun elapsed() = SystemClock.elapsedRealtime() - started

    override fun onStartJob(params: JobParameters): Boolean {
        started = SystemClock.elapsedRealtime()
        val live = MainActivity.live
        val age = started - Process.getStartElapsedRealtime()
        log(
            "job.start id=${params.jobId} thread=${Thread.currentThread().name} mainLooper=${Looper.myLooper() == Looper.getMainLooper()} " +
                "activityPageAlive=${live != null} processAge=${age}ms"
        )
        val q = params.extras.getString("q") ?: ""
        val mixed = params.extras.getInt("mixed") == 1
        val done = { result: JSONObject ->
            log("job.done after ${elapsed()}ms $result")
            Notify.post(this, "job", "Job finished", result.optString("summary"))
            page?.destroy()
            page = null
            jobFinished(params, false)
        }
        if (params.extras.getInt("offmain") == 1) {
            // Is the main thread a rule or a habit? A thread with a looper of its own.
            val thread = HandlerThread("spike-webview").apply { start() }
            Handler(thread.looper).post {
                try {
                    val made = Page(applicationContext, "job-offmain", "job.html?$q", mixed) { _, _, _, _ -> false }
                    made.jobDone = done
                    log("job.offmain: a web view was made on ${Thread.currentThread().name}")
                } catch (e: Throwable) {
                    log("job.offmain: making a web view on ${Thread.currentThread().name} threw $e")
                    Handler(Looper.getMainLooper()).post { jobFinished(params, false) }
                }
            }
            return true
        }
        if (params.extras.getInt("reuse") == 1 && live != null) {
            // The activity's page is still there (the app is only stopped): ask it.
            live.jobDone = done
            live.emit("job", JSONObject().put("q", q))
            return true
        }
        val t = SystemClock.elapsedRealtime()
        page = Page(applicationContext, "job", "job.html?$q", mixed) { _, _, _, _ -> false }.also { it.jobDone = done }
        log("job: web view made from the application context in ${SystemClock.elapsedRealtime() - t}ms")
        return true
    }

    // The system takes the job back: its time ran out, a constraint stopped holding, the
    // app was put in a worse bucket, the device went idle.
    override fun onStopJob(params: JobParameters): Boolean {
        val reason = if (Build.VERSION.SDK_INT >= 31) params.stopReason else -1
        log("job.stop after ${elapsed()}ms stopReason=$reason")
        page?.destroy()
        page = null
        return false
    }
}
