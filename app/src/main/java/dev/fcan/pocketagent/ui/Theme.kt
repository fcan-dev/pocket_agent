package dev.fcan.pocketagent.ui

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// One dark theme, one accent, one radius scale.
//
// The app is dark-locked rather than following the system: everything here is a
// working surface, and a light variant would be a second design to maintain and get
// wrong. Every foreground/background pair below is asserted to pass WCAG AA in
// TokensTest, so a future palette change cannot quietly ship unreadable text.

// Graphite ramp. Cool neutrals throughout, so the accent reads as the one
// deliberate colour on screen.
val Background = Color(0xFF0E0F11)
val SurfaceColor = Color(0xFF16181B)
val CardSurface = Color(0xFF1D1F24)
val Outline = Color(0xFF26282D)

// Text. Faint is deliberately lighter than a typical "tertiary": it carries hint copy
// at 13sp, which AA still applies to.
val TextPrimary = Color(0xFFE9EAED)
val TextMuted = Color(0xFF9AA0A8)
val TextFaint = Color(0xFF7C838D)

// One accent, used identically everywhere it appears.
val Accent = Color(0xFF4F8EB3)
// Dark, not light: filled accents carry body-sized text, so the foreground
// has to clear 4.5:1 against the mid-brightness blue.
val OnAccent = Color(0xFF0E1114)

val Danger = Color(0xFFE5484D)

/** One documented radius scale. Nothing in the app uses a value that is not here. */
object ShapeScale {
	/** Large surfaces: the canvas panel, the sidebar, the push strip. */
	val panel = 20.dp
	/** Content cards: item tiles, diff blocks. */
	val card = 14.dp
	/** Anything interactive: buttons, chips, handles. */
	val pill = RoundedCornerShape(percent = 50)
	val panelShape = RoundedCornerShape(panel)
	val cardShape = RoundedCornerShape(card)
}

/**
 * Display 28, title 20, body 15, label 12. Four sizes, not eight: a tool reads
 * better with a short ladder than with a long one.
 */
val PocketAgentTypography = Typography(
	headlineMedium = TextStyle(fontSize = 28.sp, lineHeight = 34.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.02).sp),
	titleLarge = TextStyle(fontSize = 20.sp, lineHeight = 26.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.01).sp),
	titleMedium = TextStyle(fontSize = 16.sp, lineHeight = 22.sp, fontWeight = FontWeight.Medium),
	bodyLarge = TextStyle(fontSize = 15.sp, lineHeight = 22.sp),
	bodyMedium = TextStyle(fontSize = 14.sp, lineHeight = 20.sp),
	labelLarge = TextStyle(fontSize = 13.sp, lineHeight = 18.sp, fontWeight = FontWeight.Medium),
	// The uppercase micro-label: wide tracking is what makes it read as a label
	// rather than small body text.
	labelSmall = TextStyle(fontSize = 12.sp, lineHeight = 16.sp, fontWeight = FontWeight.Medium, letterSpacing = 0.06.sp),
)

private val PocketAgentColors = darkColorScheme(
	primary = Accent,
	onPrimary = OnAccent,
	primaryContainer = Accent,
	onPrimaryContainer = OnAccent,
	background = Background,
	onBackground = TextPrimary,
	surface = SurfaceColor,
	onSurface = TextPrimary,
	surfaceVariant = CardSurface,
	onSurfaceVariant = TextMuted,
	outline = Outline,
	outlineVariant = Outline,
	error = Danger,
	onError = Background,
)

private val PocketAgentShapes = Shapes(
	extraSmall = ShapeScale.cardShape,
	small = ShapeScale.cardShape,
	medium = ShapeScale.cardShape,
	large = ShapeScale.panelShape,
	extraLarge = ShapeScale.panelShape,
)

@Composable
fun PocketAgentTheme(content: @Composable () -> Unit) {
	MaterialTheme(
		colorScheme = PocketAgentColors,
		typography = PocketAgentTypography,
		shapes = PocketAgentShapes,
		content = content,
	)
}
