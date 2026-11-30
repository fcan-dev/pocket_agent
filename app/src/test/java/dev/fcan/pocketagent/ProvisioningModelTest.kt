package dev.fcan.pocketagent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The settings screen's provenance line: a key from a GitHub variable, a key
 * typed on the phone, and no key at all are three different states, and the
 * screen has to tell them apart.
 */
class ProvisioningModelTest {
	private val provisioned =
		"""
		{
		  "provider": "openrouter",
		  "model": "gpt-5-mini",
		  "keySet": true,
		  "overridden": ["model"],
		  "catalogGeneratedAt": "2026-11-27T00:00:00.000Z",
		  "provisioning": {
		    "at": "2026-11-29T00:00:00.000Z",
		    "source": "startup",
		    "bootstrap": true,
		    "variables": ["POCKET_MODEL_KEY", "POCKET_PROVIDER"],
		    "sources": {
		      "apiKey": { "name": "POCKET_MODEL_KEY", "variable": true },
		      "provider": { "name": "POCKET_PROVIDER", "variable": true }
		    },
		    "warnings": ["POCKET_MODEL (gpt-9) is not in pi's catalog"]
		  }
		}
		""".trimIndent()

	@Test
	fun `a provisioned config says where each value came from`() {
		val p = parseProvisioning(provisioned)
		// what asked for the read, not where the key came from
		assertEquals("startup", p.source)
		assertTrue(p.bootstrap)
		assertEquals(listOf("POCKET_MODEL_KEY", "POCKET_PROVIDER"), p.variables)
		assertEquals(mapOf("apiKey" to "POCKET_MODEL_KEY", "provider" to "POCKET_PROVIDER"), p.sources)
		assertEquals(1, p.warnings.size)
		assertEquals(listOf("model"), p.overridden)
		assertTrue(p.keySet)
		assertEquals("2026-11-27T00:00:00.000Z", p.catalogGeneratedAt)
	}

	@Test
	fun `a report the brain did not give shows no provenance instead of failing`() {
		for (raw in listOf("", "not json", "{}", "[]")) {
			val p = parseProvisioning(raw)
			assertEquals("none", p.source)
			assertTrue(p.warnings.isEmpty())
			assertTrue(!p.keySet)
		}
	}

	@Test
	fun `the label tells GitHub's value apart from one typed on the phone`() {
		val fromGitHub = Provisioning(sources = mapOf("apiKey" to "POCKET_MODEL_KEY"), keySet = true)
		assertEquals("from POCKET_MODEL_KEY", sourceLabel(fromGitHub, "apiKey", true))

		val mine = Provisioning(overridden = listOf("apiKey"), keySet = true)
		assertEquals("set on this phone", sourceLabel(mine, "apiKey", true))

		val old = Provisioning(keySet = true)
		assertEquals("set in Settings", sourceLabel(old, "apiKey", true))

		assertEquals("not set", sourceLabel(Provisioning(), "apiKey", false))
	}

	@Test
	fun `the catalog line appears only when pi named a date`() {
		assertEquals("", catalogLabel(""))
		assertEquals("", catalogLabel("nope"))
		assertEquals("model list from pi, 2026-11-27", catalogLabel("2026-11-27T00:00:00.000Z"))
	}
}
