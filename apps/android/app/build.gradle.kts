import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

fun env(name: String, default: String = "") = System.getenv(name) ?: default

android {
    namespace = "dev.omni.pilot"
    compileSdk = 37
    buildToolsVersion = "37.0.0"

    defaultConfig {
        applicationId = "dev.omni.pilot"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.0.1"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        // The Google Maps key is read from the environment only (never written to a file or printed); without it the
        // location editor falls back to the paste and coordinate fields (plan 37b ruling 17).
        manifestPlaceholders["mapsApiKey"] = env("OMNI_GOOGLE_MAPS_API_KEY")
        buildConfigField("boolean", "HAS_MAPS_KEY", env("OMNI_GOOGLE_MAPS_API_KEY").isNotBlank().toString())
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".dev"
            versionNameSuffix = "-dev"
            isDebuggable = true
            buildConfigField("String", "API_URL", "\"${env("OMNI_API_URL", "http://10.0.2.2:8787")}\"")
            buildConfigField("String", "SUPABASE_URL", "\"${env("OMNI_SUPABASE_URL", "http://10.0.2.2:54321")}\"")
        }
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            buildConfigField("String", "API_URL", "\"${env("OMNI_API_URL")}\"")
            buildConfigField("String", "SUPABASE_URL", "\"${env("OMNI_SUPABASE_URL")}\"")
        }
        all {
            buildConfigField("String", "SUPABASE_PUBLISHABLE_KEY", "\"${env("OMNI_SUPABASE_PUBLISHABLE_KEY")}\"")
            buildConfigField("String", "PILOT_BRANCH_ID", "\"${env("OMNI_PILOT_BRANCH_ID")}\"")
            buildConfigField("String", "GOOGLE_WEB_CLIENT_ID", "\"${env("OMNI_GOOGLE_WEB_CLIENT_ID")}\"")
            buildConfigField("String", "FIREBASE_API_KEY", "\"${env("OMNI_FIREBASE_API_KEY")}\"")
            buildConfigField("String", "FIREBASE_APP_ID", "\"${env("OMNI_FIREBASE_APP_ID")}\"")
            buildConfigField("String", "FIREBASE_PROJECT_ID", "\"${env("OMNI_FIREBASE_PROJECT_ID")}\"")
            buildConfigField("String", "FIREBASE_SENDER_ID", "\"${env("OMNI_FIREBASE_SENDER_ID")}\"")
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    testOptions.unitTests.isIncludeAndroidResources = true
}

kotlin {
    compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }
}

dependencies {
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.material3)
    implementation(libs.compose.icons.core)
    implementation(libs.compose.ui.tooling.preview)
    implementation(libs.navigation.compose)
    implementation(libs.activity.compose)
    implementation(libs.lifecycle.viewmodel.compose)
    implementation(libs.lifecycle.runtime.compose)
    implementation(libs.appcompat)
    implementation(libs.core.ktx)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.coroutines.android)
    implementation(libs.okhttp)
    implementation(libs.datastore.preferences)
    implementation(libs.supabase.auth)
    implementation(libs.ktor.client.okhttp)
    implementation(libs.credentials)
    implementation(libs.credentials.play.services.auth)
    implementation(libs.googleid)
    implementation(libs.firebase.messaging)
    implementation(libs.haze)
    implementation(libs.haze.blur)
    implementation(libs.exifinterface)
    implementation(libs.maps.compose)
    implementation(libs.play.services.maps)

    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(platform(libs.compose.bom))
    testImplementation(libs.compose.ui.test.junit4)
    testImplementation(libs.turbine)
    testImplementation(libs.mockwebserver3)
    testImplementation(libs.coroutines.test)
    testImplementation(libs.androidx.test.core)
    testImplementation(libs.androidx.test.ext.junit)
    debugImplementation(platform(libs.compose.bom))
    debugImplementation(libs.compose.ui.test.manifest)
}
