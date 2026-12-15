plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val ciRun = System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull() ?: 1
val linkAssets = layout.buildDirectory.dir("generated/linkAssets")
// Il carattere dell'interfaccia (Archivo) è quello di bbb: lo stesso file, preso da app/web/fonts
val copyLink = tasks.register<Copy>("copyLink") {
    from("../../../app/web/fonts") {
        include("archivo-latin-wdth-normal.woff2", "ARCHIVO-LICENSE.txt")
    }
    into(linkAssets.map { it.dir("fonts") })
}
tasks.named("preBuild") { dependsOn(copyLink) }

val keystorePath: String? = System.getenv("ANDROID_KEYSTORE_PATH")

android {
    namespace = "com.wkisai.parole"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.wkisai.parole"
        minSdk = 26
        targetSdk = 35
        versionCode = ciRun
        versionName = "1.0.$ciRun"
    }

    // Interfaccia e motore dell'analisi: parole/web (analisi.js è lo stesso file che usa lo scan)
    sourceSets {
        getByName("main") {
            assets.srcDirs("../../web", linkAssets)
        }
    }

    signingConfigs {
        create("release") {
            if (keystorePath != null) {
                storeFile = file(keystorePath)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = if (keystorePath != null) signingConfigs.getByName("release")
            else signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
}

dependencies {
    implementation("androidx.webkit:webkit:1.12.1")
}
