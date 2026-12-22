// The app's task in the background (`tasks.*` in src/bridge.tjs): one periodic JobScheduler
// job, with no library (WorkManager would add 226 KB and 50 ms to every launch:
// spikes/background-android.md). It is in the manifest only for an app that declares tasks.
//
// When the system runs the job, the run goes to the page: the activity's, if it is alive, or
// a page started headless with the application's context and no window. A web view that is
// not paused counts itself visible, so a headless page runs at full speed; `info.headless`
// tells it why it is there. The page says when the run is over (`tasks.done`); a run that
// passes its deadline, or that the system stops, is cut off and the job asks to be run again.

package net.tosijs.shell

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.os.Handler
import android.os.Looper
import java.io.File
import org.json.JSONObject

class TaskJob : JobService() {
    companion object {
        private const val ID = 1
        // The shortest period Android allows, and so the shortest anywhere (TASK_MIN_INTERVAL).
        const val MIN_INTERVAL = 15 * 60 * 1000L
        // Inside the ten minutes a job is promised.
        private const val RUN_TIME = 9 * 60 * 1000L

        // The headless page while a run has one, and how to cut its run off.
        private var headless: Page? = null
        private var cutOff: (() -> Unit)? = null

        // Schedules the job. False when there is no job service (the config does not declare
        // tasks) or the system refused.
        fun schedule(context: Context, every: Long, network: Boolean): Boolean {
            val scheduler = context.getSystemService(JobScheduler::class.java) ?: return false
            // An app schedules its task every time it starts, and scheduling a job again
            // replaces it, stopping a run in progress (a headless page's, which has just
            // scheduled it too). The same job is left alone.
            val network = if (network) JobInfo.NETWORK_TYPE_ANY else JobInfo.NETWORK_TYPE_NONE
            scheduler.getPendingJob(ID)?.let { pending ->
                @Suppress("DEPRECATION") // getNetworkType is what JobInfo.Builder set
                if (pending.intervalMillis == every && pending.networkType == network) return true
            }
            val job = JobInfo.Builder(ID, ComponentName(context, TaskJob::class.java))
                .setPeriodic(every, maxOf(JobInfo.getMinFlexMillis(), every / 3))
                .setPersisted(true)
            job.setRequiredNetworkType(network)
            return try {
                scheduler.schedule(job.build()) == JobScheduler.RESULT_SUCCESS
            } catch (e: IllegalArgumentException) {
                false // no such service in this build
            }
        }

        fun cancel(context: Context) {
            context.getSystemService(JobScheduler::class.java)?.cancel(ID)
        }

        // The player opened the app: a headless page gives way, and its run is cut off.
        fun stopHeadless() {
            cutOff?.invoke()
        }
    }

    override fun onStartJob(params: JobParameters): Boolean {
        // At most once per interval: a run the page did on its own (catch-up, the timer) counts.
        val record = try {
            JSONObject(File(dataDir, "tosijs-native.json").readText()).optJSONObject("tasks")
        } catch (e: Exception) {
            null
        }
        val every = record?.optLong("every", 0) ?: 0
        val lastRun = record?.optLong("lastRun", 0) ?: 0
        if (every > 0 && lastRun > 0 && System.currentTimeMillis() - lastRun < every / 2) return false

        val deadline = System.currentTimeMillis() + RUN_TIME
        val main = Handler(Looper.getMainLooper())
        var finished = false
        var page: Page? = null
        fun finish(again: Boolean) {
            if (finished) return
            finished = true
            main.removeCallbacksAndMessages(null)
            page?.let {
                it.shell.abandonRun()
                it.close()
                if (headless === it) {
                    headless = null
                    cutOff = null
                }
            }
            jobFinished(params, again)
        }
        val live = MainActivity.live?.get()
        if (live != null && !live.isFinishing) {
            live.runTask(deadline) { finish(false) }
        } else {
            val started = Page(applicationContext, Headless(applicationContext), headless = true) { finish(true) }
            if (!started.ready) {
                started.close()
                return false
            }
            page = started
            headless = started
            cutOff = { finish(true) }
            // The page has no handler yet: the run waits in `tasks.due` until it asks.
            started.shell.wake(deadline) { finish(false) }
            started.load()
        }
        main.postDelayed({ finish(true) }, RUN_TIME)
        return true
    }

    // The system stopped the job (its constraints went away, or its time ran out).
    override fun onStopJob(params: JobParameters): Boolean {
        stopHeadless()
        return true
    }
}

// What a page with no window can do: run, and nothing that needs the player.
class Headless(private val context: Context) : Platform {
    override fun keepAwake(on: Boolean) = false
    override fun back() = false

    override fun open(link: String) = false

    override fun share(title: String?, text: String, files: List<Pair<java.io.File, String>>, done: (String) -> Unit) =
        done("unavailable")

    override fun permission(permission: String) =
        if (context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED) "granted" else "prompt"

    override fun ask(permissions: List<String>, done: () -> Unit) = done()

    override fun requestReview(done: (Boolean) -> Unit) = done(false)

    override fun purchaseActivity(): android.app.Activity? = null

    // A task runs with nobody looking: no settings page to open.
    override fun openSettings(page: String) = false

    override fun hideSplash() = Unit

    override fun darkBarIcons(): Boolean? = null
}
