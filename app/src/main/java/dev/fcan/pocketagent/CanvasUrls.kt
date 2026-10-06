package dev.fcan.pocketagent

import java.net.URI
import java.net.URLEncoder

/**
 * Canvas URLs, and the one rule that keeps a WebView safe here.
 *
 * A language model writes the markup these pages load, so navigation is the boundary
 * rather than a nicety: a web item may only ever point back at the brain on loopback.
 * Anything else is refused before the request leaves the device.
 */
fun canvasUrl(brainUrl: String): String = "${brainUrl.trimEnd('/')}/canvas/"

fun canvasItemUrl(brainUrl: String, id: String): String =
	"${brainUrl.trimEnd('/')}/canvas/items/${URLEncoder.encode(id, "UTF-8")}/"

fun isAllowedCanvasNavigation(url: String): Boolean {
	val host = runCatching { URI(url).host }.getOrNull() ?: return false
	return host == "127.0.0.1" || host == "localhost"
}
