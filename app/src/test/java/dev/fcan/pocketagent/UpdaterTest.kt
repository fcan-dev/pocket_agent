package dev.fcan.pocketagent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The rolling release keeps a constant asset name, so the published versionCode
 * comes from the release notes the workflow writes ("Automated build N …").
 */
class UpdaterTest {

	private fun release(body: String, assetName: String = "pocket-agent.apk") =
		"""{"body":${org.json.JSONObject.quote(body)},"assets":[{"name":"$assetName","id":99}]}"""

	@Test
	fun `a release names its version`() {
		val update = Updater.parseUpdate(
			release("0.7.0\n\nrelease: 0.7.0 — ship from chat\n\nAutomated build 21 from abc1234."),
			installed = 20,
		)
		assertEquals(Update(21, 99, "pocket-agent.apk", "0.7.0"), update)
	}

	@Test
	fun `a newer release offers its constant asset`() {
		val update = Updater.parseUpdate(release("Automated build 21 from abc1234."), installed = 20)
		assertEquals(Update(21, 99, "pocket-agent.apk"), update)
	}

	@Test
	fun `an equal or older release offers nothing`() {
		assertNull(Updater.parseUpdate(release("Automated build 20 from abc1234."), installed = 20))
		assertNull(Updater.parseUpdate(release("Automated build 19 from abc1234."), installed = 20))
	}

	@Test
	fun `a release without the version note offers nothing`() {
		assertNull(Updater.parseUpdate(release("Some hand-written notes."), installed = 1))
	}

	@Test
	fun `a release without the apk asset offers nothing`() {
		val json = """{"body":"Automated build 21 from abc1234.","assets":[]}"""
		assertNull(Updater.parseUpdate(json, installed = 1))
	}

	@Test
	fun `a malformed payload offers nothing rather than throwing`() {
		assertNull(Updater.parseUpdate("not json", installed = 1))
		assertNull(Updater.parseUpdate("{}", installed = 1))
	}
}
