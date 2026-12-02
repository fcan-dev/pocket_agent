package dev.fcan.pocketagent

import kotlinx.coroutines.flow.MutableStateFlow

/**
 * The update download in flight, if any, and how far it got.
 *
 * `UpdateService` owns the work; this object is how a screen sees it. Both live
 * in the same process, so a StateFlow is the whole channel — no database, no
 * broadcast, no polling.
 */
object UpdateDownload {

	data class State(
		val received: Long = 0L,
		val total: Long = 0L,
		val done: Boolean = false,
		val error: String? = null,
	) {
		/** Null when the server never said how large the APK is: draw an indeterminate bar. */
		val fraction: Float?
			get() = if (total > 0L) (received.toFloat() / total).coerceIn(0f, 1f) else null

		val percent: Int?
			get() = fraction?.let { (it * 100).toInt() }

		/** Working, and not yet at an answer. */
		val running: Boolean get() = !done && error == null
	}

	val state = MutableStateFlow<State?>(null)

	fun start() {
		state.value = State()
	}

	fun progress(received: Long, total: Long) {
		state.value = (state.value ?: State()).copy(received = received, total = total)
	}

	fun finish() {
		state.value = (state.value ?: State()).copy(done = true)
	}

	fun fail(message: String) {
		state.value = (state.value ?: State()).copy(error = message)
	}

	fun clear() {
		state.value = null
	}
}
