package dev.fcan.pocketagent

/**
 * Setup is three facts, and any of them can be missing.
 *
 * The brain reports them already — was this APK built with a setup token
 * (`bootstrap`), could the fork's variables be read (`provisioning.variables`),
 * and is a key in use (`keySet`) — so the app can say which one is missing
 * instead of looking like an app that simply will not answer.
 */
enum class FirstRunState {
	/** Nothing to say: either the brain is not up yet, or setup is done. */
	None,

	/** Built without the baked token: the fork was never wired into this APK. */
	NoToken,

	/** The token works but the fork has no settings — or they could not be read. */
	NoModelSettings,

	/** Settings arrived, but no key for the chosen provider. */
	NoKey,
}

fun firstRunState(health: Health?, provisioning: Provisioning, configLoaded: Boolean = true): FirstRunState = when {
	// The brain is starting, or has crashed. Settings → Brain is where that lives;
	// a setup banner here would be advice about the wrong problem.
	health == null -> FirstRunState.None
	// Before /config has answered, an empty variable list means "not known yet".
	!configLoaded -> FirstRunState.None
	!health.bootstrap -> FirstRunState.NoToken
	provisioning.variables.isEmpty() -> FirstRunState.NoModelSettings
	!health.keySet -> FirstRunState.NoKey
	else -> FirstRunState.None
}

fun firstRunMessage(state: FirstRunState, warnings: List<String> = emptyList()): String = when (state) {
	FirstRunState.None -> ""
	FirstRunState.NoToken ->
		"This APK was built without a setup token. Run npx pocket-agent-setup on your computer, then install the new APK."
	FirstRunState.NoModelSettings ->
		if (warnings.isNotEmpty()) {
			"Could not read the fork's settings. Tap Sync in Settings, or run npx pocket-agent-setup again."
		} else {
			"The fork has no model settings. Add them in Settings, or run npx pocket-agent-setup again."
		}
	FirstRunState.NoKey -> "No model key is set for this provider. Add one in Settings \u2192 Endpoint."
}
