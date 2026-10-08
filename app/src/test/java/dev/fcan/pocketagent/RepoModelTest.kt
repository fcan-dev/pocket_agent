package dev.fcan.pocketagent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RepoModelTest {

	private fun summary(
		files: Int = 0,
		ahead: Int = 0,
		cloned: Boolean = true,
		remote: Boolean = true,
	) = RepoSummary(
		target = RepoTarget.Shell,
		cloned = cloned,
		branch = "main",
		hasRemote = remote,
		files = List(files) { RepoFile("f$it", "modified") },
		ahead = ahead,
	)

	@Test
	fun `a lane that was never cloned offers nothing`() {
		val s = summary(files = 3, cloned = false)
		assertFalse(s.isDirty)
		assertFalse(s.hasUnpushed)
		assertFalse(s.isClean)
		assertFalse(s.canCommit)
		assertFalse(s.canPush)
	}

	@Test
	fun `changed files can be committed`() {
		assertTrue(summary(files = 2).canCommit)
		assertFalse(summary().canCommit)
	}

	@Test
	fun `changed files alone cannot be pushed`() {
		assertFalse(summary(files = 2).canPush)
	}

	@Test
	fun `unpushed commits can be pushed when a remote exists`() {
		assertTrue(summary(ahead = 2).canPush)
		assertFalse(summary(ahead = 2, remote = false).canPush)
	}

	@Test
	fun `a clean lane has nothing to do`() {
		val s = summary()
		assertTrue(s.isClean)
		assertFalse(s.canCommit)
		assertFalse(s.canPush)
	}

	@Test
	fun `dirty and unpushed offer both actions`() {
		val s = summary(files = 1, ahead = 1)
		assertTrue(s.isDirty)
		assertTrue(s.hasUnpushed)
		assertTrue(s.canCommit)
		assertTrue(s.canPush)
		assertFalse(s.isClean)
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
}
