package dev.fcan.pocketagent.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import dev.fcan.pocketagent.FirstRunState
import dev.fcan.pocketagent.firstRunMessage

/**
 * One line above Chat when setup is not finished.
 *
 * It is not an error state: it says which of the three facts is missing and
 * where it comes from, because an APK that was built from a half-configured fork
 * looks exactly like a working app until you ask it something.
 */
@Composable
fun FirstRunBanner(
	state: FirstRunState,
	warnings: List<String> = emptyList(),
	onOpenSettings: () -> Unit = {},
	modifier: Modifier = Modifier,
) {
	if (state == FirstRunState.None) return

	Row(
		modifier = modifier
			.fillMaxWidth()
			.background(SurfaceColor)
			.padding(start = 16.dp, end = 8.dp, top = 8.dp, bottom = 8.dp),
		verticalAlignment = Alignment.CenterVertically,
	) {
		Text(
			text = firstRunMessage(state, warnings),
			style = MaterialTheme.typography.bodySmall,
			color = TextMuted,
			modifier = Modifier.weight(1f),
		)
		Spacer(modifier = Modifier.width(8.dp))
		Text(
			text = "Settings",
			style = MaterialTheme.typography.bodySmall,
			color = Accent,
			modifier = Modifier.clickable { onOpenSettings() }.padding(horizontal = 8.dp, vertical = 4.dp),
		)
	}
}
