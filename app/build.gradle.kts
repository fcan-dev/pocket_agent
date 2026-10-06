import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
	id("com.android.application")
	id("org.jetbrains.kotlin.android")
	id("org.jetbrains.kotlin.plugin.compose")
}

android {
	namespace = "dev.fcan.pocketagent"
	compileSdk = 36

	defaultConfig {
		applicationId = "dev.fcan.pocketagent"
		minSdk = 26
		targetSdk = 36
		versionCode = 1
		versionName = "0.1.0"
	}

	buildTypes {
		release {
			isMinifyEnabled = false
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

dependencies {
	val composeBom = platform("androidx.compose:compose-bom:2025.12.01")
	implementation(composeBom)

	implementation("androidx.core:core-ktx:1.17.0")
	implementation("androidx.activity:activity-compose:1.11.0")
	implementation("androidx.compose.ui:ui")
	implementation("androidx.compose.ui:ui-graphics")
	implementation("androidx.compose.material3:material3")
}
