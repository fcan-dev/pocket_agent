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
	fun `allows external https resources`() {
		// Canvas items may pull images, scripts, fonts and fetch from the web; an
		// ordinary page should not be walled off from the internet.
		assertTrue(isAllowedCanvasResource("https://fonts.googleapis.com/css?family=Geist"))
		assertTrue(isAllowedCanvasResource("https://api.open-meteo.com/v1/forecast?latitude=1"))
		assertTrue(isAllowedCanvasResource("https://example.com/radar.png"))
	}

	@Test
	fun `still allows loopback resources over http`() {
		assertTrue(isAllowedCanvasResource("http://127.0.0.1:8787/canvas/items/clock/app.js"))
		assertTrue(isAllowedCanvasResource("http://localhost:8787/canvas/reload.js"))
	}

	@Test
	fun `refuses plain http to the outside`() {
		assertFalse(isAllowedCanvasResource("http://example.com/x.png"))
		assertFalse(isAllowedCanvasResource("http://192.168.1.5:8080/data.json"))
		assertFalse(isAllowedCanvasResource("http://127.0.0.1.evil.com/x.png"))
	}

	@Test
	fun `refuses schemes that are not http or https`() {
		assertFalse(isAllowedCanvasResource("file:///etc/passwd"))
		assertFalse(isAllowedCanvasResource("javascript:alert(1)"))
		assertFalse(isAllowedCanvasResource("data:text/html,<b>x</b>"))
		assertFalse(isAllowedCanvasResource("ftp://example.com/x"))
		assertFalse(isAllowedCanvasResource(""))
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
