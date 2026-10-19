package dev.fcan.pocketagent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ConversationModelTest {

	@Test
	fun `prompt sections keep their lock state`() {
		val json = """
			{"promptPreview":[
				{"title":"preamble","text":"You are Pocket Agent.","locked":false},
				{"title":"paths","text":"Your working directory is /x.","locked":true}
			]}
		"""
		val sections = parsePromptSections(json)
		assertEquals(2, sections.size)
		assertEquals(PromptSection("preamble", "You are Pocket Agent.", false), sections[0])
		assertTrue(sections[1].locked)
	}

	@Test
	fun `endpoints round-trip their fields`() {
		val json = """{"endpoints":[{"name":"Local Mac","baseUrl":"http://192.168.1.50:8080/v1","apiKey":"k"}]}"""
		val endpoints = parseEndpoints(json)
		assertEquals(listOf(Endpoint("Local Mac", "http://192.168.1.50:8080/v1", "k")), endpoints)
	}

	@Test
	fun `endpoints without a key default to empty`() {
		val json = """{"endpoints":[{"name":"Local","baseUrl":"http://a/v1"}]}"""
		assertEquals(listOf(Endpoint("Local", "http://a/v1", "")), parseEndpoints(json))
	}

	@Test
	fun `slug matches the brain's rule so the app knows its own provider ids`() {
		assertEquals("local-mac", slug("Local Mac"))
		assertEquals("llama-cpp-server", slug("llama.cpp server"))
		assertEquals("endpoint", slug("  "))
	}
}
