package dev.fcan.pocketagent

import java.net.URI
import java.net.URLEncoder

/**
 * Canvas URLs, and the two rules that keep a WebView safe here.
 *
 * A language model writes the markup these pages load. The canvas itself may only
 * ever navigate back to the brain on loopback, so a click cannot turn it into a
 * browser. Its *resources*, though, are ordinary web: a page may load images,
 * scripts, fonts, iframes and call HTTPS APIs. Only file/content locals and
 * plain-http requests to the outside stay refused.
 */
fun canvasUrl(brainUrl: String): String = "${brainUrl.trimEnd('/')}/canvas/"

fun canvasItemUrl(brainUrl: String, id: String): String =
	"${brainUrl.trimEnd('/')}/canvas/items/${URLEncoder.encode(id, "UTF-8")}/"

private fun isLoopbackHost(host: String?): Boolean = host == "127.0.0.1" || host == "localhost"

/** Where the canvas itself may navigate: the brain on loopback only. */
fun isAllowedCanvasNavigation(url: String): Boolean =
	isLoopbackHost(runCatching { URI(url).host }.getOrNull())

/**
 * What a canvas page may load: loopback, or anything over HTTPS. Plain http to the
 * outside is refused, so an item can never downgrade the user's traffic.
 */
fun isAllowedCanvasResource(url: String): Boolean {
	val uri = runCatching { URI(url) }.getOrNull() ?: return false
	if (isLoopbackHost(uri.host)) return true
	return uri.scheme.equals("https", ignoreCase = true)
}
