import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
	id("com.android.application")
	id("org.jetbrains.kotlin.android")
	id("org.jetbrains.kotlin.plugin.compose")
}

// A stable key is what lets a new APK install over the old one *without* wiping
// the brain's data. CI provides it via SIGNING_KEYSTORE; without it we fall back
// to the throwaway debug key, which cannot update an installed app.
val stableKeystore = System.getenv("SIGNING_KEYSTORE")

android {
	namespace = "dev.fcan.pocketagent"
	compileSdk = 36

	defaultConfig {
		applicationId = "dev.fcan.pocketagent"
		minSdk = 26
		targetSdk = 36
		// Monotonic so the package installer accepts each new build as an update.
		versionCode = System.getenv("VERSION_CODE")?.toIntOrNull() ?: 1
		// The human-facing version. CI can override it, which a tagged release does.
		versionName = System.getenv("VERSION_NAME")?.takeIf { it.isNotBlank() } ?: "0.8.0"
	}

	signingConfigs {
		if (stableKeystore != null) {
			create("stable") {
				storeFile = file(stableKeystore)
				storePassword = System.getenv("SIGNING_STORE_PASSWORD")
				keyAlias = System.getenv("SIGNING_KEY_ALIAS")
				keyPassword = System.getenv("SIGNING_KEY_PASSWORD")
			}
		}
	}

	buildTypes {
		getByName("debug") {
			if (stableKeystore != null) signingConfig = signingConfigs.getByName("stable")
		}
		getByName("release") {
			isMinifyEnabled = false
			if (stableKeystore != null) signingConfig = signingConfigs.getByName("stable")
		}
	}

	compileOptions {
		sourceCompatibility = JavaVersion.VERSION_17
		targetCompatibility = JavaVersion.VERSION_17
	}

	buildFeatures {
		compose = true
	}

	// The bundled Node runtime is executed as a file, so the native libs must be
	// extracted to disk (Android 6+ otherwise maps them straight from the APK).
	packaging {
		jniLibs {
			useLegacyPackaging = true
		}
	}
}

kotlin {
	compilerOptions {
		jvmTarget.set(JvmTarget.JVM_17)
	}
}

// The APK should open with this repo already cloned. The zip is generated,
// not committed; a workspace that already exists on the phone is left alone.
tasks.register<Exec>("bundleSource") {
	workingDir = rootProject.projectDir
	commandLine("bash", "tools/bundle-source.sh")
}
tasks.named("preBuild").configure { dependsOn("bundleSource") }

dependencies {
	testImplementation("junit:junit:4.13.2")
	// The Android org.json is a stub under plain JVM tests: JSONObject would return
	// nulls and every parsing test would pass while proving nothing.
	testImplementation("org.json:json:20240303")
	val composeBom = platform("androidx.compose:compose-bom:2025.12.01")
	implementation(composeBom)

	implementation("androidx.core:core-ktx:1.17.0")
	implementation("androidx.activity:activity-compose:1.11.0")
	implementation("androidx.compose.ui:ui")
	implementation("androidx.compose.ui:ui-graphics")
	implementation("androidx.compose.material3:material3")
	implementation("androidx.compose.material:material-icons-core")
	// Markdown parsing for replies. pi's TUI uses `marked` and draws its own
	// output; this is the JVM equivalent of that split — the parser is the
	// dependency, the renderer (ui/MarkdownView.kt) is ours.
	implementation("org.commonmark:commonmark:0.24.0")
	implementation("org.commonmark:commonmark-ext-gfm-tables:0.24.0")
	implementation("org.commonmark:commonmark-ext-gfm-strikethrough:0.24.0")
}
