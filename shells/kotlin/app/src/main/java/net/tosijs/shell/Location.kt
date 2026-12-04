// Location (`location.*` in src/bridge.tjs) on Android, with the platform's LocationManager:
// no Google Play services, so no fused location client, and the app runs on any Android. The
// WebView's own geolocation is refused (spikes/android.md); location goes through here.
//
// Nothing here asks the player: the shell's `permissions.request` does, for coarse and fine
// together (Android 12 and later let the player choose approximate). A watch keeps every fix
// in a file beside the save file, in order, and nudges the page with a `location` event; the
// page takes them (`take`), which empties the file. So a page that could not run loses no
// fix and is given none twice.
//
// A background watch is a foreground service of type location (LocationService), started
// while the app is in front, with its notification: Android then lets "while using the app"
// permission go on when the player leaves. No ACCESS_BACKGROUND_LOCATION, which Play
// reviews separately. The service is in the manifest only for `background: true`.

package net.tosijs.shell

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.LocationListener
import android.location.LocationManager
import android.location.LocationRequest
import android.os.Build
import android.os.CancellationSignal
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

class LocationService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val notification = Location.notification(this)
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(Location.NOTIFICATION, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
        } else {
            startForeground(Location.NOTIFICATION, notification)
        }
        return START_NOT_STICKY
    }
}

object Location {
    internal const val NOTIFICATION = 8
    private const val CHANNEL = "location"
    private val main = Handler(Looper.getMainLooper())
    private var listener: LocationListener? = null
    private var serviceRunning = false

    // The page to nudge (the live page's shell sets it).
    var emit: ((String, JSONObject) -> Unit)? = null

    val watching get() = listener != null

    private fun manager(context: Context) = context.getSystemService(LocationManager::class.java)

    private fun file(context: Context) = File(context.dataDir, "tosijs-native.location")

    // The service exists only in an app that declares a background watch.
    fun backgroundBuilt(context: Context): Boolean = try {
        context.packageManager.getServiceInfo(ComponentName(context, LocationService::class.java), 0).enabled
    } catch (e: PackageManager.NameNotFoundException) {
        false
    }

    private fun allowed(context: Context, permission: String) =
        context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    // Coarse is granted whenever fine is: either is "granted".
    fun granted(context: Context) = allowed(context, Manifest.permission.ACCESS_COARSE_LOCATION)

    // The device's location switch (Quick Settings, Settings > Location): off, no app gets a
    // fix, whatever its permission, and every provider says it is disabled.
    private fun switchedOn(context: Context): Boolean =
        if (Build.VERSION.SDK_INT >= 28) manager(context).isLocationEnabled
        else manager(context).getProviders(true).any { it != LocationManager.PASSIVE_PROVIDER }

    private fun precise(context: Context) = allowed(context, Manifest.permission.ACCESS_FINE_LOCATION)

    // The providers to ask, best first: the fused one where there is one (Android 12 and
    // later; Play services' on most phones, AOSP's own elsewhere, or none), GPS when precise
    // location is allowed, and the network's. Only the enabled ones: a disabled provider
    // answers nothing, and without permission there are none.
    private fun providers(context: Context): List<String> {
        val enabled = manager(context).getProviders(true)
        return listOfNotNull(
            LocationManager.FUSED_PROVIDER.takeIf { Build.VERSION.SDK_INT >= 31 && it in enabled },
            LocationManager.GPS_PROVIDER.takeIf { precise(context) && it in enabled },
            LocationManager.NETWORK_PROVIDER.takeIf { it in enabled },
        ).ifEmpty { enabled.filter { it != LocationManager.PASSIVE_PROVIDER } }
    }

    // A route needs the best the device has: a fused provider asked at its default
    // (balanced) quality never turns GPS on, and gave the emulator's GPS no fix at all.
    private fun request(context: Context, distance: Float) =
        LocationRequest.Builder(1000L)
            .setMinUpdateDistanceMeters(distance)
            .setQuality(if (precise(context)) LocationRequest.QUALITY_HIGH_ACCURACY else LocationRequest.QUALITY_BALANCED_POWER_ACCURACY)
            .build()

    private fun fix(location: android.location.Location): JSONObject? {
        // A fix with no accuracy says nothing about where the device is within it.
        if (!location.hasAccuracy()) return null
        val fix = JSONObject()
            .put("latitude", location.latitude)
            .put("longitude", location.longitude)
            .put("accuracy", location.accuracy.toDouble())
            .put("altitude", if (location.hasAltitude()) location.altitude else JSONObject.NULL)
            .put(
                "altitudeAccuracy",
                if (Build.VERSION.SDK_INT >= 26 && location.hasVerticalAccuracy()) location.verticalAccuracyMeters.toDouble() else JSONObject.NULL,
            )
            .put("heading", if (location.hasBearing()) location.bearing.toDouble() else JSONObject.NULL)
            .put("speed", if (location.hasSpeed()) location.speed.toDouble() else JSONObject.NULL)
            .put("at", location.time)
        return fix
    }

    /**
     * Where the device is now, or null: not allowed, location off, or nothing within 15 s. A
     * fix the system took in the last 30 s is the answer at once; otherwise every provider is
     * asked and the first fix wins (GPS may answer in seconds where the fused provider waits).
     */
    @Suppress("MissingPermission", "DEPRECATION")
    fun current(context: Context, done: (JSONObject?) -> Unit) {
        if (!granted(context)) return done(null)
        val manager = manager(context)
        val asked = providers(context)
        if (asked.isEmpty()) return done(null)
        val recent = asked.mapNotNull { manager.getLastKnownLocation(it) }
            .filter { it.hasAccuracy() && System.currentTimeMillis() - it.time < 30_000 }
            .maxByOrNull { it.time }
        if (recent != null) return done(fix(recent))
        val cancels = mutableListOf<() -> Unit>()
        var answered = false
        var waiting = asked.size
        // The first fix wins; nothing, once every provider has said it has nothing.
        val answer = { location: android.location.Location? ->
            val found = location?.let { fix(it) }
            waiting--
            if (!answered && (found != null || waiting == 0)) {
                answered = true
                cancels.forEach { it() }
                done(found)
            }
        }
        for (provider in asked) {
            if (Build.VERSION.SDK_INT >= 31) {
                val cancel = CancellationSignal()
                manager.getCurrentLocation(provider, request(context, 0f), cancel, context.mainExecutor) { answer(it) }
                cancels.add { cancel.cancel() }
            } else if (Build.VERSION.SDK_INT >= 30) {
                val cancel = CancellationSignal()
                manager.getCurrentLocation(provider, cancel, context.mainExecutor) { answer(it) }
                cancels.add { cancel.cancel() }
            } else {
                val single = LocationListener { answer(it) }
                manager.requestSingleUpdate(provider, single, Looper.getMainLooper())
                cancels.add { manager.removeUpdates(single) }
            }
        }
        main.postDelayed({
            if (!answered) {
                answered = true
                cancels.forEach { it() }
                done(null)
            }
        }, 15_000)
    }

    /**
     * Starts recording, `distance` metres apart. Answers "background" when the service keeps it
     * going after the player leaves, "foreground", "denied" when not allowed, or "off" when the
     * device's location is switched off: then nothing starts, since no fix would ever come (the
     * A17 once ran its service for 17 minutes, "recording", with location off).
     */
    @Suppress("MissingPermission")
    fun watch(context: Context, distance: Float, background: Boolean): String {
        val app = context.applicationContext
        if (!granted(app)) return "denied"
        val provider = providers(app).firstOrNull()
        if (!switchedOn(app) || provider == null) {
            stop(app)
            return "off"
        }
        stopUpdates(app)
        if (background && backgroundBuilt(app) && !serviceRunning) {
            try {
                app.startForegroundService(Intent(app, LocationService::class.java))
                serviceRunning = true
            } catch (e: Exception) {
                // Not allowed from the background (Android 12 and later): the player is not
                // here, or the page called too late. It records while the app is in front.
            }
        }
        val updates = LocationListener { location -> fix(location)?.let { keep(app, listOf(it)) } }
        if (Build.VERSION.SDK_INT >= 31) {
            manager(app).requestLocationUpdates(provider, request(app, distance), app.mainExecutor, updates)
        } else {
            manager(app).requestLocationUpdates(provider, 1000L, distance, updates, Looper.getMainLooper())
        }
        listener = updates
        return if (serviceRunning) "background" else "foreground"
    }

    private fun stopUpdates(context: Context) {
        listener?.let { manager(context).removeUpdates(it) }
        listener = null
    }

    fun stop(context: Context) {
        val app = context.applicationContext
        stopUpdates(app)
        if (serviceRunning) app.stopService(Intent(app, LocationService::class.java))
        serviceRunning = false
    }

    /** The fixes kept since the page last asked, oldest first; asking empties the file. */
    fun take(context: Context): JSONArray {
        val kept = file(context)
        val fixes = JSONArray()
        if (!kept.isFile) return fixes
        for (line in kept.readLines()) {
            if (line.isBlank()) continue
            try {
                fixes.put(JSONObject(line))
            } catch (e: Exception) {
                // A line cut short by the app being ended mid-write: not a fix.
            }
        }
        kept.delete()
        return fixes
    }

    /** Appends fixes to the file and tells the page. Also what `debug.location` does. */
    fun keep(context: Context, fixes: List<JSONObject>) {
        if (fixes.isEmpty()) return
        file(context).appendText(fixes.joinToString("") { "$it\n" })
        emit?.invoke("location", JSONObject())
    }

    fun reset(context: Context) {
        stop(context)
        file(context).delete()
    }

    internal fun notification(context: Context): Notification {
        if (Build.VERSION.SDK_INT >= 26) {
            context.getSystemService(NotificationManager::class.java)
                .createNotificationChannel(NotificationChannel(CHANNEL, "Location", NotificationManager.IMPORTANCE_LOW))
        }
        val name = context.applicationInfo.loadLabel(context.packageManager)
        val builder = Notification.Builder(context, CHANNEL).setSmallIcon(R.drawable.notice)
            .setContentTitle(name).setContentText("Using your location")
            .setVisibility(Notification.VISIBILITY_PUBLIC).setOngoing(true)
        context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
            builder.setContentIntent(PendingIntent.getActivity(context, 0, it, PendingIntent.FLAG_IMMUTABLE))
        }
        return builder.build()
    }
}
