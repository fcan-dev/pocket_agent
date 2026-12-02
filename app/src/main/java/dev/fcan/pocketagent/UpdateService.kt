package dev.fcan.pocketagent

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Downloads the next APK where leaving the app cannot kill it.
 *
 * The update is tens of megabytes, so the work belongs in a foreground service,
 * the same way a reply does: a notification with a moving percentage while it
 * runs, and a "tap to install" one when it lands. The installer itself can only
 * be opened from an activity, so the tap is the handoff.
 */
class UpdateService : Service() {
	private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
	private var job: Job? = null
	private var shownPercent = -1

	override fun onBind(intent: Intent?): IBinder? = null

	override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
		val repoUrl = intent?.getStringExtra(EXTRA_REPO)
		if (repoUrl.isNullOrBlank()) {
			stopSelf()
			return START_NOT_STICKY
		}
		val token = intent.getStringExtra(EXTRA_TOKEN).orEmpty()
		val update = Update(
			versionCode = intent.getIntExtra(EXTRA_VERSION_CODE, 0),
			assetId = intent.getLongExtra(EXTRA_ASSET_ID, 0L),
			assetName = intent.getStringExtra(EXTRA_ASSET_NAME) ?: "pocket-agent.apk",
			versionName = intent.getStringExtra(EXTRA_VERSION_NAME),
		)

		// A second tap while the first download runs must not reset the bar.
		if (job != null) return START_NOT_STICKY
		UpdateDownload.start()
		startInForeground(notification("Downloading update", null).build())

		job = scope.launch {
			try {
				val apk = Updater.download(applicationContext, repoUrl, token, update) { received, total ->
					UpdateDownload.progress(received, total)
					val percent = UpdateDownload.state.value?.percent
					if (percent != null && percent != shownPercent) {
						shownPercent = percent
						startInForeground(notification("Downloading update · $percent%", percent).build())
					}
				}
				UpdateDownload.finish()
				ready(apk, update)
			} catch (cancelled: CancellationException) {
				throw cancelled
			} catch (t: Throwable) {
				val message = t.message ?: "Update failed"
				UpdateDownload.fail(message)
				post(READY_ID, notification("Update failed", null).setOngoing(false).setAutoCancel(true).build())
			} finally {
				stopForeground(STOP_FOREGROUND_REMOVE)
				stopSelf()
			}
		}
		return START_NOT_STICKY
	}

	override fun onDestroy() {
		job?.cancel()
		scope.coroutineContext[Job]?.cancel()
		super.onDestroy()
	}

	/** The download is on disk; the tap opens the installer through MainActivity. */
	private fun ready(apk: java.io.File, update: Update) {
		val open = PendingIntent.getActivity(
			this,
			1,
			Intent(this, MainActivity::class.java)
				.putExtra(EXTRA_INSTALL, apk.absolutePath)
				.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
			PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
		)
		val version = update.versionName?.let { " · $it" } ?: ""
		post(
			READY_ID,
			notification("Update ready$version", null)
				.setContentText("Tap to install")
				.setContentIntent(open)
				.setOngoing(false)
				.setAutoCancel(true)
				.build(),
		)
	}

	private fun startInForeground(notification: android.app.Notification) {
		try {
			if (Build.VERSION.SDK_INT >= 34) {
				startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
			} else {
				startForeground(NOTIFICATION_ID, notification)
			}
		} catch (_: Throwable) {
			// A refused foreground start still leaves the download running in this
			// process; it just will not survive the app being left.
		}
	}

	private fun post(id: Int, notification: android.app.Notification) {
		runCatching { getSystemService(NotificationManager::class.java).notify(id, notification) }
	}

	private fun notification(title: String, percent: Int?): NotificationCompat.Builder {
		val manager = getSystemService(NotificationManager::class.java)
		if (manager.getNotificationChannel(CHANNEL) == null) {
			manager.createNotificationChannel(
				NotificationChannel(CHANNEL, "App updates", NotificationManager.IMPORTANCE_DEFAULT).apply {
					description = "Downloads a new APK and says when it is ready to install"
					setShowBadge(false)
				},
			)
		}
		val open = PendingIntent.getActivity(
			this,
			0,
			Intent(this, MainActivity::class.java),
			PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
		)
		return NotificationCompat.Builder(this, CHANNEL)
			.setSmallIcon(android.R.drawable.stat_sys_download)
			.setContentTitle(title)
			.setContentText("Pocket Agent update")
			.setContentIntent(open)
			.setOnlyAlertOnce(true)
			.setSilent(true)
			.setOngoing(true)
			.setCategory(NotificationCompat.CATEGORY_PROGRESS)
			.apply {
				if (percent != null) setProgress(100, percent, false) else setProgress(0, 0, true)
			}
	}

	companion object {
		private const val CHANNEL = "updates"
		private const val NOTIFICATION_ID = 8
		private const val READY_ID = 9

		/** The finished APK's path, carried by the "tap to install" notification. */
		const val EXTRA_INSTALL = "installUpdate"
		private const val EXTRA_REPO = "repoUrl"
		private const val EXTRA_TOKEN = "token"
		private const val EXTRA_ASSET_ID = "assetId"
		private const val EXTRA_ASSET_NAME = "assetName"
		private const val EXTRA_VERSION_CODE = "versionCode"
		private const val EXTRA_VERSION_NAME = "versionName"

		fun start(context: Context, repoUrl: String, token: String, update: Update) {
			val intent = Intent(context, UpdateService::class.java)
				.putExtra(EXTRA_REPO, repoUrl)
				.putExtra(EXTRA_TOKEN, token)
				.putExtra(EXTRA_ASSET_ID, update.assetId)
				.putExtra(EXTRA_ASSET_NAME, update.assetName)
				.putExtra(EXTRA_VERSION_CODE, update.versionCode)
				.putExtra(EXTRA_VERSION_NAME, update.versionName)
			ContextCompat.startForegroundService(context, intent)
		}
	}
}
