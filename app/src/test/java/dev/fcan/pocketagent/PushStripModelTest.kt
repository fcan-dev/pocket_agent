package dev.fcan.pocketagent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PushStripModelTest {

	private fun summary(files: Int, cloned: Boolean = true, remote: Boolean = true) =
		RepoSummary(
			target = RepoTarget.Shell,
			cloned = cloned,
			branch = "main",
			hasRemote = remote,
			files = List(files) { RepoFile("f$it", "modified") },
		)

	@Test
	fun `hidden when the repo is clean`() {
		assertFalse(pushStripVisible(summary(0)))
	}

	@Test
	fun `shown when there are changes`() {
		assertTrue(pushStripVisible(summary(2)))
	}

	@Test
	fun `hidden when the repo was never cloned`() {
		assertFalse(pushStripVisible(summary(3, cloned = false)))
	}

	@Test
	fun `shell builds an apk and canvas does not`() {
		assertTrue(RepoTarget.Shell.triggersBuild)
		assertFalse(RepoTarget.Canvas.triggersBuild)
	}

	@Test
	fun `targets map to the brain's route slugs`() {
		assertEquals("shell", RepoTarget.Shell.slug)
		assertEquals("canvas", RepoTarget.Canvas.slug)
	}

	@Test
	fun `push is unavailable without a remote`() {
		assertFalse(canPush(summary(1, remote = false)))
		assertTrue(canPush(summary(1, remote = true)))
	}
}
