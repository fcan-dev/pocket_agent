package dev.fcan.pocketagent

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The two pieces of the update download that can be checked without a phone:
 * the copy loop that reports progress, and the arithmetic the bar is drawn from.
 */
class UpdateDownloadTest {

	@Test
	fun `bytes are copied whole and reported as they land`() {
		val bytes = ByteArray(300_000) { (it % 251).toByte() }
		val out = ByteArrayOutputStream()
		val reports = mutableListOf<Pair<Long, Long>>()

		Updater.copyWithProgress(ByteArrayInputStream(bytes), out, bytes.size.toLong()) { received, total ->
			reports += received to total
		}

		assertArrayEquals(bytes, out.toByteArray())
		assertEquals("the bar starts at zero", 0L, reports.first().first)
		assertEquals("and ends at the whole file", bytes.size.toLong(), reports.last().first)
		assertEquals("measured against the length the server gave", bytes.size.toLong(), reports.last().second)
		assertTrue("progress never goes backwards", reports.zipWithNext().all { (a, b) -> b.first >= a.first })
	}

	@Test
	fun `a server that gave no length means no percentage`() {
		assertNull(UpdateDownload.State(received = 10, total = 0).fraction)
		assertNull(UpdateDownload.State(received = 10, total = 0).percent)
	}

	@Test
	fun `a percentage is the fraction of what was promised`() {
		assertEquals(50, UpdateDownload.State(received = 5, total = 10).percent)
		assertEquals(0, UpdateDownload.State(received = 0, total = 10).percent)
		// A server that under-reported must not produce 140%.
		assertEquals(1f, UpdateDownload.State(received = 14, total = 10).fraction)
	}

	@Test
	fun `running stops at an answer, right or wrong`() {
		assertTrue(UpdateDownload.State().running)
		assertFalse(UpdateDownload.State(done = true).running)
		assertFalse(UpdateDownload.State(error = "no network").running)
	}
}
