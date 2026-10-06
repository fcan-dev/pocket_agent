package dev.fcan.pocketagent

import dev.fcan.pocketagent.ui.SidebarState
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SidebarStateTest {

	@Test
	fun `starts closed`() {
		assertFalse(SidebarState().isOpen)
	}

	@Test
	fun `opens and closes`() {
		val state = SidebarState()
		state.open()
		assertTrue(state.isOpen)
		state.close()
		assertFalse(state.isOpen)
	}

	@Test
	fun `opening twice stays open`() {
		val state = SidebarState()
		state.open()
		state.open()
		assertTrue(state.isOpen)
	}
}
