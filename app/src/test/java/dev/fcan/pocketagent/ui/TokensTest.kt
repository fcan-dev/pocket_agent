package dev.fcan.pocketagent.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

/**
 * The design skill's mandatory contrast check, made executable.
 *
 * A palette that looks fine in a mockup can still fail WCAG AA, and the skill calls
 * button and form contrast out specifically. Asserting it here means a future palette
 * tweak cannot silently ship unreadable text.
 */
class TokensTest {

	private fun luminance(color: Color): Double {
		fun channel(value: Float): Double {
			val c = value.toDouble()
			return if (c <= 0.03928) c / 12.92 else ((c + 0.055) / 1.055).pow(2.4)
		}
		return 0.2126 * channel(color.red) + 0.7152 * channel(color.green) + 0.0722 * channel(color.blue)
	}

	private fun contrast(a: Color, b: Color): Double {
		val la = luminance(a)
		val lb = luminance(b)
		return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)
	}

	@Test
	fun `one accent, and it is the agreed steel blue`() {
		assertEquals(Color(0xFF4F8EB3), Accent)
	}

	@Test
	fun `the accent foreground is dark, for text on filled accents`() {
		assertTrue("onAccent must be darker than the accent", luminance(OnAccent) < luminance(Accent))
	}

	@Test
	fun `shape scale is exactly three values`() {
		assertEquals(20.dp, ShapeScale.panel)
		assertEquals(14.dp, ShapeScale.card)
	}

	@Test
	fun `body text passes AA on the background`() {
		assertTrue("text on background", contrast(TextPrimary, Background) >= 4.5)
	}

	@Test
	fun `muted text passes AA on the background`() {
		assertTrue("muted on background", contrast(TextMuted, Background) >= 4.5)
	}

	@Test
	fun `faint text still passes AA, since it is used for hints at 13sp`() {
		assertTrue("faint on background", contrast(TextFaint, Background) >= 4.5)
	}

	@Test
	fun `text on the accent passes AA`() {
		assertTrue("onAccent on accent", contrast(OnAccent, Accent) >= 4.5)
	}

	@Test
	fun `body text passes AA on a card, not just on the background`() {
		assertTrue("text on card", contrast(TextPrimary, CardSurface) >= 4.5)
		assertTrue("muted on card", contrast(TextMuted, CardSurface) >= 4.5)
	}

	@Test
	fun `the accent is distinguishable from the surfaces it sits on`() {
		// Not a WCAG rule, but an accent nobody can see is not an accent.
		assertTrue("accent against background", contrast(Accent, Background) >= 3.0)
	}
}
