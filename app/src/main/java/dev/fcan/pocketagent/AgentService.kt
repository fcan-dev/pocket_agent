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
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Keeps the process, and the brain inside it, alive after the user leaves the
 * app or turns the screen off. A run in flight also holds a wake lock so the
 * CPU is not frozen mid-reply.
 */
class AgentService : Service() {
	private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
	private var poll: Job? = null
	private lateinit var wakeLock: PowerManager.WakeLock
	private var shown = "Pocket Agent is running"

	override fun onBind(intent: Intent?): IBinder? = null

	override fun onCreate() {
		super.onCreate()
		wakeLock = (getSystemService(POWER_SERVICE) as PowerManager)
			.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "pocketagent:run")
			.apply { setReferenceCounted(false) }
	}

	override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
		startInForeground(shown)
		val restart = intent?.getBooleanExtra(EXTRA_RESTART, false) == true
		scope.launch {
			if (restart) BrainProcess.stop()
			BrainProcess.start(applicationContext)
		}
		if (poll == null) poll = scope.launch { poll() }
		return START_STICKY
	}

	override fun onDestroy() {
		poll?.cancel()
		scope.coroutineContext[Job]?.cancel()
		if (::wakeLock.isInitialized && wakeLock.isHeld) wakeLock.release()
		super.onDestroy()
	}

	private suspend fun poll() {
		val url = "http://127.0.0.1:${BrainProcess.PORT}"
		while (scope.isActive) {
			val phases = runCatching { Brain.sessions(url).sessions.map { it.phase } }.getOrDefault(emptyList())
			val label = agentStatusLabel(phases)
			val busy = phases.any { it == "thinking" || it == "responding" }
			if (::wakeLock.isInitialized) {
				if (busy && !wakeLock.isHeld) wakeLock.acquire()
				if (!busy && wakeLock.isHeld) wakeLock.release()
			}
			if (label != shown) {
				shown = label
				withContext(Dispatchers.Main) { startInForeground(label) }
			}
			delay(2_000)
		}
	}

	private fun startInForeground(text: String) {
		val notification = notification(text)
		try {
			if (Build.VERSION.SDK_INT >= 34) {
				startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
			} else {
				startForeground(NOTIFICATION_ID, notification)
			}
		} catch (_: Throwable) {
			// Without the notification the process can still host the brain; it
			// just will not survive the user leaving the app.
		}
	}

	private fun notification(text: String): android.app.Notification {
		val manager = getSystemService(NotificationManager::class.java)
		if (manager.getNotificationChannel(CHANNEL) == null) {
			manager.createNotificationChannel(
				NotificationChannel(CHANNEL, "Agent", NotificationManager.IMPORTANCE_LOW).apply {
					description = "Shows while Pocket Agent is working"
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
			.setSmallIcon(android.R.drawable.stat_notify_sync)
			.setContentTitle(text)
			.setContentText("Pocket Agent keeps working in the background")
			.setContentIntent(open)
			.setOngoing(true)
			.setOnlyAlertOnce(true)
			.setCategory(NotificationCompat.CATEGORY_SERVICE)
			.build()
	}

	companion object {
		private const val CHANNEL = "agent"
		private const val NOTIFICATION_ID = 7
		private const val EXTRA_RESTART = "restart"

		fun start(context: Context, restart: Boolean = false) {
			val intent = Intent(context, AgentService::class.java).putExtra(EXTRA_RESTART, restart)
			ContextCompat.startForegroundService(context, intent)
		}
	}
}
