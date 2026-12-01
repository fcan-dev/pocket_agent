package dev.fcan.pocketagent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * What the app says when setup is not finished.
 *
 * Three facts decide it — was the APK built with a setup token, could the fork's
 * variables be read, and is there a key in use — and each one has exactly one
 * message, naming the one thing that is missing.
 */
class FirstRunTest {
	private fun health(bootstrap: Boolean = true, keySet: Boolean = true) =
		Health(
			node = "v24.0.0",
			pid = 1,
			bundled = true,
			uptimeMs = 1_000,
			provider = "openrouter",
			model = "openrouter/openai/gpt-5-mini",
			keySet = keySet,
			cwd = "/data/workspace",
			repoCloned = true,
			repoBranch = "main",
			changedFiles = 0,
			build = "42",
			bootstrap = bootstrap,
		)

	@Test
	fun noBrainYet() =
		assertEquals(FirstRunState.None, firstRunState(null, Provisioning()))

	@Test
	fun builtWithoutTheToken() =
		assertEquals(
			FirstRunState.NoToken,
			firstRunState(health(bootstrap = false), Provisioning(variables = listOf("POCKET_MODEL_KEY"))),
		)

	@Test
	fun forkHadNoModelSettings() =
		assertEquals(FirstRunState.NoModelSettings, firstRunState(health(), Provisioning()))

	@Test
	fun provisionedButNoKey() =
		assertEquals(
			FirstRunState.NoKey,
			firstRunState(health(keySet = false), Provisioning(variables = listOf("POCKET_MODEL_KEY"))),
		)

	@Test
	fun working() =
		assertEquals(
			FirstRunState.None,
			firstRunState(health(), Provisioning(variables = listOf("POCKET_MODEL_KEY"))),
		)

	@Test
	fun messageNamesTheCommand() =
		assertTrue(firstRunMessage(FirstRunState.NoToken).contains("npx pocket-agent-setup"))

	@Test
	fun anUnreadableForkSaysToSync() =
		assertTrue(
			firstRunMessage(FirstRunState.NoModelSettings, warnings = listOf("GitHub answered 403"))
				.contains("Sync"),
		)

	@Test
	fun anUnreadConfigSaysNothing() =
		// Before /config has answered, "no variables" means "not known yet". Saying
		// "run setup again" at every launch would be advice about a non-problem.
		assertEquals(FirstRunState.None, firstRunState(health(), Provisioning(), configLoaded = false))

	@Test
	fun nothingToSayWhenWorking() =
		assertEquals("", firstRunMessage(FirstRunState.None))
}
