package dev.fcan.pocketagent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CanvasUrlTest {

	@Test
	fun `builds the canvas url`() {
		assertEquals("http://127.0.0.1:8787/canvas/", canvasUrl("http://127.0.0.1:8787"))
		assertEquals("http://127.0.0.1:8787/canvas/", canvasUrl("http://127.0.0.1:8787/"))
	}

	@Test
	fun `builds an item url`() {
		assertEquals("http://127.0.0.1:8787/canvas/items/clock/", canvasItemUrl("http://127.0.0.1:8787", "clock"))
	}

	@Test
	fun `escapes an item id`() {
		assertEquals("http://127.0.0.1:8787/canvas/items/a%2Fb/", canvasItemUrl("http://127.0.0.1:8787", "a/b"))
	}

	@Test
	fun `allows only loopback navigation`() {
		assertTrue(isAllowedCanvasNavigation("http://127.0.0.1:8787/canvas/items/clock/"))
		assertTrue(isAllowedCanvasNavigation("http://localhost:8787/canvas/"))
		assertFalse(isAllowedCanvasNavigation("https://example.com"))
		assertFalse(isAllowedCanvasNavigation("http://192.168.1.5:8787/"))
		assertFalse(isAllowedCanvasNavigation("http://127.0.0.1.evil.com/"))
	}

	@Test
	fun `a remote subresource is refused, since navigation is not the only way out`() {
		// The WebView blocks these in shouldInterceptRequest, not only on navigation.
		// Without that a page could still pull a remote font, script or tracking pixel.
		assertFalse(isAllowedCanvasNavigation("https://fonts.googleapis.com/css?family=Geist"))
		assertFalse(isAllowedCanvasNavigation("https://evil.example/pixel.gif"))
		assertTrue(isAllowedCanvasNavigation("http://127.0.0.1:8787/canvas/items/clock/app.js"))
	}

	@Test
	fun `refuses anything that is not a url`() {
		assertFalse(isAllowedCanvasNavigation("javascript:alert(1)"))
		assertFalse(isAllowedCanvasNavigation("file:///etc/passwd"))
		assertFalse(isAllowedCanvasNavigation(""))
	}

	@Test
	fun `a data uri is not loopback`() {
		// A data URL has no host, so it cannot pass the guard. Web items have no reason
		// to navigate to one; they can inline what they need.
		assertFalse(isAllowedCanvasNavigation("data:text/html,<script>alert(1)</script>"))
	}
}
