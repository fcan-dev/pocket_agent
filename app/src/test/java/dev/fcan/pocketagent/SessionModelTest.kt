package dev.fcan.pocketagent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionModelTest {

	@Test
	fun `titles clip the way the brain clips them`() {
		assertEquals("fix the scroll", clipTitle("  fix the\nscroll  "))
		assertEquals("", clipTitle("   "))
		assertEquals("x".repeat(28), clipTitle("x".repeat(28)))
		assertEquals("x".repeat(27) + "…", clipTitle("x".repeat(29)))
	}

	@Test
	fun `a run with no text yet is thinking, and text or a tool is responding`() {
		assertEquals("idle", runPhase(emptyList(), busy = false))
		assertEquals("thinking", runPhase(emptyList(), busy = true))
		assertEquals("thinking", runPhase(listOf(YouPart("u", "hi"), ThinkingPart("t", "m", "hmm")), busy = true))
		assertEquals(
			"responding",
			runPhase(listOf(ThinkingPart("t", "m", "hmm"), TextPart("a", "m", "hello")), busy = true),
		)
		assertEquals("responding", runPhase(listOf(ToolPart("t", "c", "edit", "a.kt", "{}")), busy = true))
	}

	@Test
	fun `the notification names thinking ahead of responding`() {
		assertEquals("Pocket Agent is running", agentStatusLabel(emptyList()))
		assertEquals("Responding…", agentStatusLabel(listOf("responding", "idle")))
		assertEquals("Thinking…", agentStatusLabel(listOf("responding", "thinking")))
	}

	@Test
	fun `session json round-trips`() {
		val list = parseSessionList(
			"""{"active":"2","sessions":[{"id":"1","title":"Chat","busy":false,"phase":"idle"},{"id":"2","title":"Fix scroll","busy":true,"phase":"thinking"}]}""",
		)
		assertEquals("2", list.active)
		assertEquals(2, list.sessions.size)
		assertEquals(RemoteSession("2", "Fix scroll", true, "thinking"), list.sessions[1])
		assertEquals(RemoteSession("9", "New chat", false, "idle"), parseRemoteSession("""{"id":"9"}"""))
		assertEquals("7", parseSessionList("""{"sessions":[{"id":7}]}""").sessions[0].id)
		assertTrue(parseSessionList("nope").sessions.isEmpty())
	}

	@Test
	fun `a local run keeps its title and stays busy when the poll is behind`() {
		val local = listOf(
			ChatTab(
				id = "1",
				title = "Fix scroll",
				parts = listOf(YouPart("u", "hi")),
				input = "next",
				busy = true,
				localRun = true,
				loaded = true,
				phase = "thinking",
			),
		)
		val remote = SessionList("1", listOf(RemoteSession("1", "New chat", busy = false, phase = "idle")))
		val (merged, active) = mergeSessions(local, remote)
		assertEquals("1", active)
		assertEquals("Fix scroll", merged[0].title)
		assertEquals("next", merged[0].input)
		assertEquals(1, merged[0].parts.size)
		assertTrue(merged[0].busy)
		assertEquals("thinking", merged[0].phase)
	}

	@Test
	fun `a tab running on the server shows up and a closed one drops`() {
		val local = listOf(ChatTab(id = "1", title = "Chat", loaded = true, input = "draft"))
		val remote = SessionList(
			"2",
			listOf(
				RemoteSession("2", "Other", busy = true, phase = "responding"),
			),
		)
		val (merged, suggested) = mergeSessions(local, remote)
		assertEquals("2", suggested)
		assertEquals(1, merged.size)
		assertTrue(merged[0].busy)
		assertEquals("responding", merged[0].phase)
		assertEquals("2", keepActive(current = "1", suggested = suggested, tabs = merged))
		assertEquals("2", keepActive(current = "2", suggested = "1", tabs = merged))
	}

	@Test
	fun `an open tab is not replaced by the one the brain last created`() {
		val tabs = listOf(ChatTab(id = "1", title = "A"), ChatTab(id = "2", title = "B"))
		assertEquals("1", keepActive(current = "1", suggested = "2", tabs = tabs))
		assertFalse(isPlaceholderTitle("Fix scroll"))
		assertTrue(isPlaceholderTitle("Chat"))
	}
}