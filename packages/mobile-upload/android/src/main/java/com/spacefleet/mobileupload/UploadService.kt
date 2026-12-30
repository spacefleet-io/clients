package com.spacefleet.mobileupload

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log

/**
 * Keeps an upload going with the app in the background or the screen off, behind its progress notification. The upload
 * itself runs in JS; this service only holds the process, the processor and the Wi-Fi awake. If Android kills the
 * process the service does not come back: the queue on disk resumes when the app is opened.
 */
class UploadService : Service() {
    private var wake: PowerManager.WakeLock? = null
    private var wifi: WifiManager.WifiLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        starting = false
        val shown = intent?.let { build(this, it) }
        if (shown == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, shown, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            else startForeground(NOTIFICATION_ID, shown)
        } catch (error: RuntimeException) {
            // Android refuses once the day's background time is used up: the upload then runs only while the app is open.
            Log.w(TAG, "upload.service_refused", error)
            timeUsedUp = true
            stopSelf()
            return START_NOT_STICKY
        }
        if (!wanted) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            // By number: a start asked for meanwhile keeps the service.
            stopSelf(startId)
            return START_NOT_STICKY
        }
        if (wake == null) {
            wake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "SpaceUpload:wake").apply { acquire() }
            wifi = applicationContext.getSystemService(WifiManager::class.java)
                .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "SpaceUpload:wifi").apply { acquire() }
        }
        return START_NOT_STICKY
    }

    /** Android 15 and later: the day's background time is used up, and the app is killed unless the service stops now. */
    override fun onTimeout(startId: Int, fgsType: Int) {
        Log.w(TAG, "upload.service_timeout")
        timeUsedUp = true
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        wake?.release()
        wifi?.release()
        super.onDestroy()
    }

    companion object {
        private const val TAG = "SpaceUpload"
        private const val CHANNEL_ID = "uploads"
        private const val NOTIFICATION_ID = 7402

        /** Android ended the service itself: a notification posted now would have no service left to take it away. */
        @Volatile
        var timeUsedUp = false

        // Both are read and written on the main thread only.
        private var wanted = false
        private var starting = false

        fun start(context: Context, intent: Intent) {
            context.startForegroundService(intent)
            wanted = true
            starting = true
        }

        /** Android kills the app when a service is stopped between its start and its notification: that one stops itself. */
        fun stop(context: Context) {
            wanted = false
            if (!starting) context.stopService(Intent(context, UploadService::class.java))
        }

        fun intent(context: Context, channel: String, title: String, text: String, percent: Int): Intent =
            Intent(context, UploadService::class.java)
                .putExtra("channel", channel).putExtra("title", title).putExtra("text", text).putExtra("percent", percent)

        fun update(context: Context, intent: Intent) =
            context.getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, build(context, intent))

        private fun build(context: Context, intent: Intent): Notification {
            context.getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL_ID, intent.getStringExtra("channel"), NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) }
            )
            val percent = intent.getIntExtra("percent", -1)
            val open = context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
                PendingIntent.getActivity(context, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            }
            return Notification.Builder(context, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.stat_sys_upload)
                .setContentTitle(intent.getStringExtra("title"))
                .setContentText(intent.getStringExtra("text"))
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(Notification.CATEGORY_PROGRESS)
                .setProgress(100, percent.coerceAtLeast(0), percent < 0)
                .setContentIntent(open)
                .build()
        }
    }
}
