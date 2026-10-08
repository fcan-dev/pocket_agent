package dev.fcan.pocketagent.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp

/** The app's four screens. */
enum class Screen { Canvas, Chat, Git, Settings }

/**
 * The four screens, in the place the "Canvas" title used to be.
 *
 * The selected screen keeps the big title treatment the app always had; the
 * others are quiet label text, and a short accent bar under the selection says
 * where you are. The gear is the settings screen.
 */
@Composable
fun TopBar(
	selected: Screen,
	onSelect: (Screen) -> Unit,
	trailing: (@Composable () -> Unit)? = null,
	modifier: Modifier = Modifier,
) {
	Row(
		modifier = modifier
			.fillMaxWidth()
			.padding(start = 8.dp, end = 4.dp, top = 12.dp, bottom = 4.dp),
		verticalAlignment = Alignment.Bottom,
	) {
		TopTab("Canvas", selected == Screen.Canvas) { onSelect(Screen.Canvas) }
		TopTab("Chat", selected == Screen.Chat) { onSelect(Screen.Chat) }
		TopTab("Git", selected == Screen.Git) { onSelect(Screen.Git) }
		Spacer(Modifier.weight(1f))
		trailing?.invoke()
		IconButton(onClick = { onSelect(Screen.Settings) }) {
			Icon(
				imageVector = Icons.Filled.Settings,
				contentDescription = "Settings",
				tint = if (selected == Screen.Settings) Accent else TextMuted,
			)
		}
	}
}

@Composable
private fun TopTab(label: String, selected: Boolean, onClick: () -> Unit) {
	Column(
		modifier = Modifier
			.padding(horizontal = 10.dp, vertical = 4.dp)
			.clickable(onClick = onClick),
		horizontalAlignment = Alignment.CenterHorizontally,
	) {
		Text(
			text = label,
			// The selected screen keeps the big title treatment the canvas always had.
			style = if (selected) MaterialTheme.typography.headlineMedium else MaterialTheme.typography.labelLarge,
			color = if (selected) TextPrimary else TextMuted,
		)
		Box(
			modifier = Modifier
				.padding(top = 2.dp)
				.width(24.dp)
				.height(3.dp)
				.clip(ShapeScale.pill)
				.background(if (selected) Accent else Color.Transparent),
		)
	}
}
