package dev.fcan.pocketagent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class BuildStatusTest {

	private fun run(sha: String, status: String, conclusion: String?) =
		"""{"workflow_runs":[{"head_sha":"$sha","status":"$status","conclusion":${conclusion?.let { "\"$it\"" } ?: "null"},"html_url":"https://example.com/run/1"}]}"""

	@Test
	fun `maps in progress`() {
		assertEquals(BuildState.Running, parseBuildStatus(run("abc", "in_progress", null), "abc").state)
	}

	@Test
	fun `maps queued`() {
		assertEquals(BuildState.Queued, parseBuildStatus(run("abc", "queued", null), "abc").state)
	}

	@Test
	fun `maps requested to queued`() {
		assertEquals(BuildState.Queued, parseBuildStatus(run("abc", "requested", null), "abc").state)
	}

	@Test
	fun `maps success`() {
		assertEquals(BuildState.Success, parseBuildStatus(run("abc", "completed", "success"), "abc").state)
	}

	@Test
	fun `maps failure`() {
		assertEquals(BuildState.Failure, parseBuildStatus(run("abc", "completed", "failure"), "abc").state)
	}

	@Test
	fun `maps cancelled to failure, because it did not ship`() {
		assertEquals(BuildState.Failure, parseBuildStatus(run("abc", "completed", "cancelled"), "abc").state)
	}

	@Test
	fun `unknown when no run matches the sha`() {
		assertEquals(BuildState.Unknown, parseBuildStatus(run("other", "completed", "success"), "abc").state)
	}

	@Test
	fun `matches on a sha prefix, since github may abbreviate`() {
		assertEquals(BuildState.Success, parseBuildStatus(run("abcdef123", "completed", "success"), "abc").state)
	}

	@Test
	fun `carries the run url so a failure can be opened`() {
		assertEquals("https://example.com/run/1", parseBuildStatus(run("abc", "completed", "failure"), "abc").runUrl)
	}

	@Test
	fun `a malformed response is unknown, not an exception`() {
		assertEquals(BuildState.Unknown, parseBuildStatus("not json", "abc").state)
		assertEquals(BuildState.Unknown, parseBuildStatus("""{"workflow_runs":[]}""", "abc").state)
		assertNull(parseBuildStatus("not json", "abc").runUrl)
	}
}
