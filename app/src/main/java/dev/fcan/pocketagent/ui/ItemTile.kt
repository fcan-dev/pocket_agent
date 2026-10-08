package dev.fcan.pocketagent.ui

import android.annotation.SuppressLint
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import java.io.ByteArrayInputStream
import dev.fcan.pocketagent.CanvasItem
import dev.fcan.pocketagent.canvasItemUrl
import dev.fcan.pocketagent.isAllowedCanvasNavigation
import dev.fcan.pocketagent.isAllowedCanvasResource
import dev.fcan.pocketagent.isKnownKind

/**
 * One thing on the canvas.
 *
 * A card carries the item's title as a small uppercase label and then its body. The
 * body depends entirely on `kind`, which is the point: the shell draws what it knows
 * and says so plainly when it does not, rather than rendering nothing.
 */
@Composable
fun ItemTile(item: CanvasItem, brainUrl: String, reloadToken: Int = 0, modifier: Modifier = Modifier) {
	Column(
		modifier = modifier
			.clip(ShapeScale.cardShape)
			.background(CardSurface)
			.border(1.dp, Outline, ShapeScale.cardShape),
	) {
		Text(
			text = item.title.uppercase(),
			style = MaterialTheme.typography.labelSmall,
			color = TextMuted,
			modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
		)

		Box(
			modifier = Modifier
				.fillMaxWidth()
				.weight(1f)
				.background(SurfaceColor),
		) {
			if (isKnownKind(item.kind)) {
				WebItemView(
					url = canvasItemUrl(brainUrl, item.id),
					reloadToken = reloadToken,
					modifier = Modifier.fillMaxSize(),
				)
			} else {
				PendingKind(kind = item.kind)
			}
		}
	}
}

/**
 * An item whose kind this build does not know yet.
 *
 * This is a designed state, not a fallback: the agent is allowed to stage work that
 * needs a newer build, and the tile names the kind so the waiting is legible.
 */
@Composable
private fun PendingKind(kind: String) {
	Column(
		modifier = Modifier.fillMaxSize().padding(12.dp),
		verticalArrangement = Arrangement.Center,
	) {
		Text(
			text = "Needs a newer build",
			style = MaterialTheme.typography.labelLarge,
			color = TextMuted,
		)
		Text(
			text = "This build does not know the \"$kind\" item yet.",
			style = MaterialTheme.typography.bodyMedium,
			color = TextFaint,
			modifier = Modifier.padding(top = 4.dp),
		)
	}
}

/**
 * The web body of an item.
 *
 * Loopback navigation, external HTTPS resources, no file access, no JavaScript
 * bridge. A model writes what this loads, so the WebView is a boundary rather than
 * a convenience: the canvas cannot navigate off the brain, but a page may still
 * load the web's images, scripts, fonts and fetch calls from it.
 *
 * [reloadToken] rises whenever this item's own file changed (or on a manual
 * refresh); the page reloads exactly then. It is not reloaded on recomposition
 * for opening the sidebar, so an item's state survives unrelated layout passes.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun WebItemView(url: String, reloadToken: Int = 0, modifier: Modifier = Modifier) {
	val lastToken = remember { mutableStateOf(0) }
	AndroidView(
		modifier = modifier,
		update = { view ->
			if (reloadToken != lastToken.value) {
				lastToken.value = reloadToken
				view.reload()
			}
		},
		factory = { context ->
			WebView(context).apply {
				settings.javaScriptEnabled = true
				settings.domStorageEnabled = true
				settings.allowFileAccess = false
				settings.allowContentAccess = false
				settings.setSupportZoom(false)
				webViewClient = object : WebViewClient() {
					override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
						if (request.isForMainFrame) {
							!isAllowedCanvasNavigation(request.url.toString())
						} else {
							// A sub-frame is a resource, not the canvas itself.
							!isAllowedCanvasResource(request.url.toString())
						}

					// Subresources are held to the resource rule, not the navigation one:
					// external HTTPS passes through, while file/content and plain http to
					// the outside are answered with an empty body.
					override fun shouldInterceptRequest(
						view: WebView,
						request: WebResourceRequest,
					): WebResourceResponse? =
						if (isAllowedCanvasResource(request.url.toString())) {
							null // let it through
						} else {
							WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
						}
				}
				// Loaded once, in the factory. Reloading on recomposition would drop the
				// item's state every time the sidebar opens.
				loadUrl(url)
			}
		},
	)
}

/** A rounded placeholder block, used for the loading skeleton and empty states. */
@Composable
fun SkeletonBlock(modifier: Modifier = Modifier, shape: RoundedCornerShape = ShapeScale.cardShape) {
	Box(
		modifier = modifier
			.clip(shape)
			.background(CardSurface)
			.border(1.dp, Outline, shape),
	)
}

/** Convenience for callers that want the standard tile minimum height. */
val TileMinHeight = 148.dp
