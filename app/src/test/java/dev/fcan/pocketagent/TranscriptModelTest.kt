package dev.fcan.pocketagent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.json.JSONObject

class TranscriptModelTest {

	@Test
	fun `history parts parse into the ordered model`() {
		val json = """
			{"parts":[
				{"id":"u:1","kind":"you","text":"hi"},
				{"id":"a:2:0","kind":"thinking","messageId":"a:2","text":"hmm"},
				{"id":"a:2:1","kind":"text","messageId":"a:2","text":"hello"},
				{"id":"t:c1","kind":"tool","messageId":"a:2","callId":"c1","name":"edit",
				 "args":{"path":"a.kt","content":"<10 chars>"},"status":"ok","output":"done",
				 "diff":"@@ -1 +1 @@","isError":false,"truncated":true}
			]}
		"""
		val parts = parseParts(json)
		assertEquals(4, parts.size)
		assertEquals(YouPart("u:1", "hi"), parts[0])
		assertEquals(ThinkingPart("a:2:0", "a:2", "hmm"), parts[1])
		assertEquals(TextPart("a:2:1", "a:2", "hello"), parts[2])
		val tool = parts[3] as ToolPart
		assertEquals("c1", tool.callId)
		assertEquals("edit", tool.name)
		assertEquals("a.kt", tool.summary)
		assertEquals("ok", tool.status)
		assertEquals("done", tool.output)
		assertEquals("@@ -1 +1 @@", tool.diff)
		assertTrue(tool.truncated)
	}

	@Test
	fun `a malformed history yields no parts rather than a throw`() {
		assertTrue(parseParts("not json").isEmpty())
		assertTrue(parseParts("""{"parts":"nope"}""").isEmpty())
	}

	@Test
	fun `part and delta frames build a streaming part`() {
		var parts = emptyList<Part>()
		parts = reduce(parts, "part_start", JSONObject("""{"id":"m1:0","kind":"text","messageId":"m1"}"""))
		parts = reduce(parts, "part_delta", JSONObject("""{"id":"m1:0","delta":"Hel"}"""))
		parts = reduce(parts, "part_delta", JSONObject("""{"id":"m1:0","delta":"lo"}"""))
		assertEquals(listOf(TextPart("m1:0", "m1", "Hello")), parts)
	}

	@Test
	fun `a message frame replaces what streamed for that message`() {
		var parts = listOf<Part>(TextPart("m1:0", "m1", "partial"))
		parts = reduce(
			parts,
			"message",
			JSONObject("""{"messageId":"m1","blocks":[{"type":"text","text":"the real answer"}]}"""),
		)
		assertEquals(listOf(TextPart("m1:0", "m1", "the real answer")), parts)
	}

	@Test
	fun `a message frame keeps the place of the parts it replaces`() {
		var parts = listOf<Part>(
			YouPart("u:1", "hi"),
			TextPart("m1:0", "m1", "partial"),
			NoticePart("n:1", "note"),
		)
		parts = reduce(parts, "message", JSONObject("""{"messageId":"m1","blocks":[{"type":"text","text":"real"}]}"""))
		assertEquals(YouPart("u:1", "hi"), parts[0])
		assertEquals(TextPart("m1:0", "m1", "real"), parts[1])
		assertEquals(NoticePart("n:1", "note"), parts[2])
	}

	@Test
	fun `a tool runs from start through deltas to its result`() {
		var parts = reduce(
			emptyList(),
			"message",
			JSONObject("""{"messageId":"m1","blocks":[{"type":"tool","callId":"c1","name":"bash","args":{"command":"ls"}}]}"""),
		)
		assertEquals("running", (parts.single() as ToolPart).status)
		assertEquals("ls", (parts.single() as ToolPart).summary)

		parts = reduce(parts, "tool_delta", JSONObject("""{"callId":"c1","output":{"append":"a\n"}}"""))
		parts = reduce(parts, "tool_delta", JSONObject("""{"callId":"c1","output":{"append":"b\n"}}"""))
		assertEquals("a\nb\n", (parts.single() as ToolPart).output)

		parts = reduce(parts, "tool_end", JSONObject("""{"callId":"c1","name":"bash","output":"a\nb\n","isError":false,"truncated":false}"""))
		val tool = parts.single() as ToolPart
		assertEquals("ok", tool.status)
		assertEquals("a\nb\n", tool.output)
	}

	@Test
	fun `a tool delta with set replaces the output window`() {
		var parts = reduce(
			emptyList(),
			"message",
			JSONObject("""{"messageId":"m1","blocks":[{"type":"tool","callId":"c1","name":"bash","args":{}}]}"""),
		)
		parts = reduce(parts, "tool_delta", JSONObject("""{"callId":"c1","output":{"append":"old"}}"""))
		parts = reduce(parts, "tool_delta", JSONObject("""{"callId":"c1","output":{"set":"new"}}"""))
		assertEquals("new", (parts.single() as ToolPart).output)
	}

	@Test
	fun `a tool error result is marked as an error`() {
		var parts = reduce(
			emptyList(),
			"message",
			JSONObject("""{"messageId":"m1","blocks":[{"type":"tool","callId":"c1","name":"bash","args":{}}]}"""),
		)
		parts = reduce(parts, "tool_end", JSONObject("""{"callId":"c1","name":"bash","output":"boom","isError":true,"truncated":false}"""))
		val tool = parts.single() as ToolPart
		assertEquals("error", tool.status)
		assertTrue(tool.isError)
		assertNull(tool.diff)
	}

	@Test
	fun `an error frame becomes a notice`() {
		val parts = reduce(emptyList(), "error", JSONObject("""{"error":"run failed","detail":"401"}"""))
		assertEquals(1, parts.size)
		val notice = parts.single() as NoticePart
		assertTrue(notice.isError)
		assertEquals("401", notice.text)
	}

	@Test
	fun `done stops a tool that never reported its end`() {
		var parts = reduce(
			emptyList(),
			"message",
			JSONObject("""{"messageId":"m1","blocks":[{"type":"tool","callId":"c1","name":"write","args":{}}]}"""),
		)
		parts = reduce(parts, "done", JSONObject("{}"))
		val tool = parts.single() as ToolPart
		assertEquals("error", tool.status)
		assertTrue(tool.isError)
	}

	@Test
	fun `a tool block that arrived as an error is not left running`() {
		val parts = reduce(
			emptyList(),
			"message",
			JSONObject(
				"""{"messageId":"m1","blocks":[{"type":"tool","callId":"c1","name":"write","args":{},"status":"error","output":"The model request failed before this tool ran."}]}""",
			),
		)
		val tool = parts.single() as ToolPart
		assertEquals("error", tool.status)
		assertTrue(tool.isError)
		assertEquals("The model request failed before this tool ran.", tool.output)
	}

	@Test
	fun `an error also stops a running tool`() {
		var parts = reduce(
			emptyList(),
			"message",
			JSONObject("""{"messageId":"m1","blocks":[{"type":"tool","callId":"c1","name":"write","args":{}}]}"""),
		)
		parts = reduce(parts, "error", JSONObject("""{"error":"Request timed out."}"""))
		assertEquals("error", (parts[0] as ToolPart).status)
		assertTrue(parts[1] is NoticePart)
	}

	@Test
	fun `a busy transcript with no text yet is thinking`() {
		assertEquals("thinking", runPhase(listOf(YouPart("u", "hi")), busy = true))
		assertEquals("idle", runPhase(listOf(TextPart("a", "m", "done")), busy = false))
	}

	@Test
	fun `stopping clears running tools and adds a calm note`() {
		var parts = reduce(
			emptyList(),
			"message",
			JSONObject("""{"messageId":"m1","blocks":[{"type":"tool","callId":"c1","name":"write","args":{}}]}"""),
		)
		parts = stopped(parts)
		assertEquals("error", (parts[0] as ToolPart).status)
		val note = parts[1] as NoticePart
		assertEquals("Stopped.", note.text)
		assertFalse(note.isError)
	}
}
