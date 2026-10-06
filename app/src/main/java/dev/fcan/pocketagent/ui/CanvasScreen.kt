package dev.fcan.pocketagent.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import dev.fcan.pocketagent.Brain
import dev.fcan.pocketagent.CanvasItem
import kotlinx.coroutines.delay

/** What the screen is doing right now. All three are designed states, none is blank. */
private sealed interface CanvasState {
	data object Loading : CanvasState
	data class Ready(val items: List<CanvasItem>) : CanvasState
	data class Unreachable(val detail: String) : CanvasState
}

/**
 * The only screen in the app.
 *
 * It renders whatever the manifest lists, in order, and nothing else. There is no
 * navigation here and no chrome beyond a title: the canvas is the user's, and the
 * shell's job is to get out of its way.
 */
@Composable
fun CanvasScreen(brainUrl: String, modifier: Modifier = Modifier) {
	var state by remember { mutableStateOf<CanvasState>(CanvasState.Loading) }
	var reloadToken by remember { mutableStateOf(0) }

	LaunchedEffect(brainUrl, reloadToken) {
		// The brain is started alongside the UI, so the canvas has to wait for it rather
		// than checking once and giving up. A skeleton while waiting is honest; "no brain"
		// when the brain is simply still booting is not.
		state = CanvasState.Loading
		var attempts = 0
		while (true) {
			if (Brain.health(brainUrl) != null) {
				state = CanvasState.Ready(Brain.canvasItems(brainUrl))
				return@LaunchedEffect
			}
			attempts++
			if (attempts >= 20) {
				state = CanvasState.Unreachable("The brain is not running.")
				return@LaunchedEffect
			}
			delay(1_500)
		}
	}

	Column(modifier = modifier.fillMaxSize()) {
		Row(
			modifier = Modifier
				.fillMaxWidth()
				.padding(start = 20.dp, end = 12.dp, top = 20.dp, bottom = 8.dp),
			verticalAlignment = Alignment.CenterVertically,
		) {
			Text(
				text = "Canvas",
				style = MaterialTheme.typography.headlineMedium,
				color = TextPrimary,
				modifier = Modifier.weight(1f),
			)
		}

		when (val current = state) {
			CanvasState.Loading -> CanvasSkeleton()
			is CanvasState.Unreachable -> CanvasUnreachable(current.detail) { reloadToken += 1 }
			is CanvasState.Ready ->
				if (current.items.isEmpty()) CanvasEmpty()
				else CanvasGrid(current.items, brainUrl)
		}
	}
}

@Composable
private fun CanvasGrid(items: List<CanvasItem>, brainUrl: String) {
	LazyVerticalGrid(
		columns = GridCells.Fixed(2),
		modifier = Modifier.fillMaxSize(),
		contentPadding = androidx.compose.foundation.layout.PaddingValues(20.dp),
		horizontalArrangement = Arrangement.spacedBy(12.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp),
	) {
		items(
			items = items,
			key = { it.id },
			// A 2x1 or 2x2 item spans two columns. Without this the manifest's size is
			// parsed and then ignored, which is worse than not having the field.
			span = { item -> GridItemSpan(if (item.size == "1x1") 1 else 2) },
		) { item ->
			ItemTile(
				item = item,
				brainUrl = brainUrl,
				modifier = Modifier
					.animateItem()
					.height(if (item.size == "2x2") 300.dp else TileMinHeight),
			)
		}
	}
}

/**
 * The first thing anyone sees, so it is composed rather than blank: it says what the
 * place is and what to do with it, in that order.
 */
@Composable
private fun CanvasEmpty() {
	Column(
		modifier = Modifier.fillMaxSize().padding(horizontal = 20.dp),
		verticalArrangement = Arrangement.Center,
	) {
		Text(
			text = "This space is yours.",
			style = MaterialTheme.typography.titleLarge,
			color = TextPrimary,
		)
		Text(
			text = "Ask the agent to add something and it appears here. A web item is live as soon as it is written, and anything else waits for the next build.",
			style = MaterialTheme.typography.bodyLarge,
			color = TextMuted,
			modifier = Modifier.padding(top = 10.dp).width(320.dp),
		)
		Row(
			modifier = Modifier.padding(top = 16.dp),
			verticalAlignment = Alignment.CenterVertically,
		) {
			AccentDot()
			Text(
				text = "Try asking for a clock, or a note pad, or something only you would want.",
				style = MaterialTheme.typography.labelLarge,
				color = TextFaint,
				modifier = Modifier.padding(start = 8.dp),
			)
		}
	}
}

@Composable
private fun AccentDot() {
	Box(
		modifier = Modifier
			.size(6.dp)
			.clip(ShapeScale.pill)
			.background(Accent),
	)
}

/** Skeleton shaped like the grid it replaces, not a spinner. */
@Composable
private fun CanvasSkeleton() {
	Column(
		modifier = Modifier.fillMaxSize().padding(20.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp),
	) {
		repeat(2) {
			Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
				SkeletonBlock(modifier = Modifier.weight(1f).height(TileMinHeight))
				SkeletonBlock(modifier = Modifier.weight(1f).height(TileMinHeight))
			}
		}
	}
}

/** Names the problem and offers the one useful action, instead of an empty canvas. */
@Composable
private fun CanvasUnreachable(detail: String, onRetry: () -> Unit) {
	Column(
		modifier = Modifier.fillMaxSize().padding(horizontal = 20.dp),
		verticalArrangement = Arrangement.Center,
	) {
		Text(
			text = "No brain",
			style = MaterialTheme.typography.titleLarge,
			color = TextPrimary,
		)
		Text(
			text = "$detail The canvas cannot load without it.",
			style = MaterialTheme.typography.bodyLarge,
			color = TextMuted,
			modifier = Modifier.padding(top = 10.dp).width(320.dp),
		)
		TextButton(onClick = onRetry, modifier = Modifier.padding(top = 8.dp)) {
			Text("Try again", color = Accent)
		}
	}
}
