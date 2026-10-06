package dev.fcan.pocketagent

import org.junit.Assert.assertEquals
import org.junit.Test

class PromptModelTest {

	@Test
	fun `reads the prompt out of a config response`() {
		val json = """{"provider":"openai","model":"gpt-4o-mini","systemPrompt":"You are Pocket Agent."}"""
		assertEquals("You are Pocket Agent.", parseSystemPrompt(json))
	}

	@Test
	fun `a missing prompt is empty, not an error`() {
		assertEquals("", parseSystemPrompt("""{"provider":"openai"}"""))
	}

	@Test
	fun `a malformed response is empty, not an error`() {
		assertEquals("", parseSystemPrompt("not json"))
		assertEquals("", parseSystemPrompt(""))
	}

	@Test
	fun `a prompt with newlines survives`() {
		val json = """{"systemPrompt":"line one\nline two"}"""
		assertEquals("line one\nline two", parseSystemPrompt(json))
	}
}
